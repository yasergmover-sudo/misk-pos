// Shift slice — the cash drawer. Written before the routes exist: every check here
// fails on today's tree and must pass once the shift slice lands.
//
// The arithmetic the shop owns:
//   expected = opening_float + cash_in - cash_out - petty_expense
//              + cash sales paid inside the shift window
//              - cash refunds inside the shift window
//   difference = counted_cash - expected_cash
//
// A close with a difference and no explanation is refused by the route AND by the
// database, because the constraint is the last line and not the only one.
import { freshDb, addProduct, check, summary, q, one } from './h.mjs';
import { loginCookie, hashPassword } from '../lib.mjs';

const { db, call, cookie } = await freshDb('19');

/* ---------- opening ---------- */

const opened = await call('POST', '/api/shifts/open', {
  cookie, body: { opening_float: 500 }
});
check('a shift opens', opened.status === 200, { status: opened.status, body: opened.json });
const shiftId = opened.json?.shift?.id;
check('the open shift has an id', Boolean(shiftId), opened.json);

if (!shiftId) {
  // Fail-before: on a tree without the shift routes there is nothing to drive.
  summary('Shift slice — drawer');
  process.exit(process.exitCode || 0);
}

const strayKey = await call('POST', '/api/shifts/open', {
  cookie, body: { opening_float: 100, note: 'ملاحظة' }
});
check('an opening note is refused: the contract is the float only',
  strayKey.status === 400, { status: strayKey.status, body: strayKey.json });

const again = await call('POST', '/api/shifts/open', {
  cookie, body: { opening_float: 100 }
});
check('a second shift cannot open while one is open',
  again.status === 409 && again.json?.error === 'shift_already_open',
  { status: again.status, body: again.json });

const stored = one(db, 'SELECT * FROM shifts WHERE id = ?', shiftId);
check('the opening float is stored', stored?.opening_float === 500, stored);
check('the shift is open with nothing counted', stored?.status === 'open' && stored?.counted_cash === null, stored);

/* ---------- movements ---------- */

const cashIn = await call('POST', `/api/shifts/${shiftId}/movement`, {
  cookie, body: { kind: 'cash_in', amount: 200, reason: 'فكة من برّه' }
});
check('cash_in is accepted', cashIn.status === 200, { status: cashIn.status, body: cashIn.json });

const cashOut = await call('POST', `/api/shifts/${shiftId}/movement`, {
  cookie, body: { kind: 'cash_out', amount: 150, reason: 'سحب لصاحب المحل' }
});
check('cash_out is accepted', cashOut.status === 200, { status: cashOut.status, body: cashOut.json });

const petty = await call('POST', `/api/shifts/${shiftId}/movement`, {
  cookie, body: { kind: 'petty_expense', amount: 50, reason: 'أكياس تغليف' }
});
check('a petty expense with a reason is accepted', petty.status === 200, { status: petty.status, body: petty.json });

const pettyNoReason = await call('POST', `/api/shifts/${shiftId}/movement`, {
  cookie, body: { kind: 'petty_expense', amount: 30, reason: '' }
});
check('a petty expense without a reason is refused', pettyNoReason.status === 400,
  { status: pettyNoReason.status, body: pettyNoReason.json });

const zero = await call('POST', `/api/shifts/${shiftId}/movement`, {
  cookie, body: { kind: 'cash_in', amount: 0, reason: 'صفر' }
});
check('a movement of zero is refused', zero.status === 400, { status: zero.status, body: zero.json });

const negative = await call('POST', `/api/shifts/${shiftId}/movement`, {
  cookie, body: { kind: 'cash_in', amount: -20, reason: 'سالب' }
});
check('a negative movement is refused', negative.status === 400, { status: negative.status, body: negative.json });

const saleAsMovement = await call('POST', `/api/shifts/${shiftId}/movement`, {
  cookie, body: { kind: 'sale', amount: 100, reason: 'بيع' }
});
check('a sale cannot be typed into the drawer by hand', saleAsMovement.status === 400,
  { status: saleAsMovement.status, body: saleAsMovement.json });

const unknownKind = await call('POST', `/api/shifts/${shiftId}/movement`, {
  cookie, body: { kind: 'withdraw', amount: 10, reason: 'x' }
});
check('an unknown movement kind is refused', unknownKind.status === 400,
  { status: unknownKind.status, body: unknownKind.json });

const movementRows = q(db, 'SELECT kind, amount, reason, user_id FROM drawer_movements WHERE shift_id = ? ORDER BY id', shiftId);
check('three movements are stored', movementRows.length === 3, movementRows);
check('every movement carries its user and its reason',
  movementRows.every(r => r.user_id > 0 && String(r.reason).length > 0), movementRows);

/* ---------- a cash sale and a card sale land in the drawer differently ---------- */

const P = addProduct(db, {
  name: 'عود كمبودي', kind: 'resale', unit: 'قطعة',
  stock_qty: 10, cost_per_unit: 100, sale_price: 250
});

const cashSale = await call('POST', '/api/sales', {
  cookie,
  body: {
    items: [{ type: 'item', product_id: P, price: 250, qty: 1, unit_kind: 'base', cost: 100 }],
    discount: 0, paid: 250, payment_method: 'cash'
  }
});
check('a cash sale is accepted', cashSale.status === 200, { status: cashSale.status, body: cashSale.json });

const cardSale = await call('POST', '/api/sales', {
  cookie,
  body: {
    items: [{ type: 'item', product_id: P, price: 250, qty: 1, unit_kind: 'base', cost: 100 }],
    discount: 0, paid: 250, payment_method: 'card'
  }
});
check('a card sale is accepted', cardSale.status === 200, { status: cardSale.status, body: cardSale.json });

const current = await call('GET', '/api/shifts/current', { cookie });
check('the current shift is readable', current.status === 200, { status: current.status, body: current.json });
check('it lists the movements', (current.json?.movements || []).length === 3, current.json?.movements);

/* 500 + 200 - 150 - 50 + 250 cash sale = 750; the card sale must not move the drawer */
check('expected cash counts the float, the movements and cash sales only',
  current.json?.expected_cash === 750, { expected: current.json?.expected_cash, body: current.json });

/* ---------- closing ---------- */

const wrongNoNote = await call('POST', `/api/shifts/${shiftId}/close`, {
  cookie, body: { counted_cash: 700, close_note: '' }
});
check('a close with an unexplained difference is refused',
  wrongNoNote.status === 400 || wrongNoNote.status === 422,
  { status: wrongNoNote.status, body: wrongNoNote.json });
const stillOpen = one(db, 'SELECT status FROM shifts WHERE id = ?', shiftId);
check('the refused close left the shift open', stillOpen?.status === 'open', stillOpen);

const wrongWithNote = await call('POST', `/api/shifts/${shiftId}/close`, {
  cookie, body: { counted_cash: 700, close_note: 'ناقص 50 مش عارف منين' }
});
check('a close with a difference and an explanation is accepted',
  wrongWithNote.status === 200, { status: wrongWithNote.status, body: wrongWithNote.json });

const closed = one(db, 'SELECT * FROM shifts WHERE id = ?', shiftId);
check('the shift is closed', closed?.status === 'closed', closed);
check('counted cash is what the shop typed', closed?.counted_cash === 700, closed);
check('expected cash is the computed 750', closed?.expected_cash === 750, closed);
check('the difference is -50, never a number the shop did not type',
  closed?.difference === -50, closed);
check('the explanation is stored', String(closed?.close_note).includes('ناقص'), closed);

const lateMovement = await call('POST', `/api/shifts/${shiftId}/movement`, {
  cookie, body: { kind: 'cash_in', amount: 10, reason: 'متأخر' }
});
check('a movement on a closed shift is refused',
  lateMovement.status === 400 || lateMovement.status === 409,
  { status: lateMovement.status, body: lateMovement.json });

const noOpen = await call('GET', '/api/shifts/current', { cookie });
check('no shift is current after the close',
  noOpen.status === 200 && (noOpen.json?.shift === null || noOpen.json?.shift === undefined),
  { status: noOpen.status, body: noOpen.json });

/* ---------- the database is the last line, not the only one ---------- */

let dbRefused = false;
try {
  db.db.prepare(
    `INSERT INTO shifts (opened_by_user_id, opening_float, opened_at, closed_at,
       counted_cash, expected_cash, difference, close_note, status)
     VALUES (1, 0, '2026-12-30T08:00:00.000Z', '2026-12-30T20:00:00.000Z',
       900, 1000, -100, '', 'closed')`
  ).run();
} catch {
  dbRefused = true;
}
check('SQL refuses a closed shift with a difference and no note', dbRefused);

/* ---------- a cashier holds a drawer too ---------- */

const cashier = (() => {
  const hash = hashPassword('cashier-pass');
  db.db.prepare(
    `INSERT INTO users (username, password_hash, role, active, created_at, must_change_password)
     VALUES ('cashier19', ?, 'cashier', 1, '2026-12-30T00:00:00.000Z', 0)`
  ).run(hash);
  return { username: 'cashier19', password: 'cashier-pass' };
})();
const cashierLogin = await call('POST', '/api/login', {
  body: { username: cashier.username, password: cashier.password }
});
const cashierCookie = loginCookie(cashier.username, cashier.password, cashierLogin);
check('the cashier signs in', Boolean(cashierCookie), { status: cashierLogin.status });

const cashierOpen = await call('POST', '/api/shifts/open', {
  cookie: cashierCookie, body: { opening_float: 0 }
});
check('a cashier can open a shift', cashierOpen.status === 200,
  { status: cashierOpen.status, body: cashierOpen.json });

const cashierShiftId = cashierOpen.json?.shift?.id;
const cashierMove = await call('POST', `/api/shifts/${cashierShiftId}/movement`, {
  cookie: cashierCookie, body: { kind: 'petty_expense', amount: 25, reason: 'مياه' }
});
check('a cashier can record a petty expense', cashierMove.status === 200,
  { status: cashierMove.status, body: cashierMove.json });

const cashierClose = await call('POST', `/api/shifts/${cashierShiftId}/close`, {
  cookie: cashierCookie, body: { counted_cash: 0, close_note: 'قفل الوردية' }
});
check('a cashier can close the drawer', cashierClose.status === 200,
  { status: cashierClose.status, body: cashierClose.json });

const cashierShift = one(db, 'SELECT expected_cash, difference FROM shifts WHERE id = ?', cashierShiftId);
check('the cashier drawer arithmetic is the same arithmetic',
  cashierShift?.expected_cash === -25 && cashierShift?.difference === 25, cashierShift);

summary('Shift slice — drawer');
