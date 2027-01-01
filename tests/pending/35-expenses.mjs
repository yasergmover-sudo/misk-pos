// 35 — المصروفات اليومية: طريقة الدفع، اللي سجّل، حركة الدرج للكاش، والحذف.
//
// القاعدة اللي المحل بيمشي عليها:
//   الكاش بيخرج من الدرج ⇒ لازم وردية مفتوحة + حركة petty_expense مربوطة بالمصروف.
//   التحويل بيتسجل كمصروف بس، مش بيلمس الدرج.
//   الحذف للمدير بس، وممنوع لو وردية المصروف اتقفلت (409 shift_closed).
import { freshDb, check, summary, q, one, addCashier } from '../fixes/h.mjs';
import { loginCookie } from '../lib.mjs';

const { db, call, cookie } = await freshDb('35');

/* ---------- 1. كاش من غير وردية ---------- */
const noShift = await call('POST', '/api/expenses', {
  cookie,
  body: { category: 'نقل', amount: 40, note: 'توصيل', payment_method: 'cash' }
});
check('cash expense without an open shift is refused', noShift.status === 409, {
  status: noShift.status, body: noShift.json
});
check('the refusal names no_open_shift', noShift.json?.error === 'no_open_shift', noShift.json);

/* ---------- 2. تحويل من غير وردية ---------- */
const transfer = await call('POST', '/api/expenses', {
  cookie,
  body: { category: 'كهربا', amount: 250, note: 'فاتورة', payment_method: 'transfer' }
});
check('a transfer expense needs no shift', transfer.status === 200, {
  status: transfer.status, body: transfer.json
});
check('the transfer keeps its method', transfer.json?.expense?.payment_method === 'transfer', transfer.json);
check('the transfer records who saved it', transfer.json?.expense?.recorded_by === 'admin', transfer.json);
const transferMovements = q(db,
  'SELECT id FROM drawer_movements WHERE reference = ?', `expense:${transfer.json?.expense?.id}`);
check('a transfer makes no drawer movement', transferMovements.length === 0, transferMovements);

/* ---------- 3. طريقة دفع غلط ---------- */
const badMethod = await call('POST', '/api/expenses', {
  cookie, body: { category: 'نقل', amount: 10, note: '', payment_method: 'card' }
});
check('an unknown payment method is refused', badMethod.status === 400, {
  status: badMethod.status, body: badMethod.json
});

/* ---------- 4. وردية مفتوحة + مصروف كاش ---------- */
const opened = await call('POST', '/api/shifts/open', {
  cookie, body: { opening_float: 300 }
});
const shiftId = opened.json?.shift?.id;
check('a shift opens for the cash test', opened.status === 200 && !!shiftId, {
  status: opened.status, body: opened.json
});

const cash = await call('POST', '/api/expenses', {
  cookie, body: { category: 'نقل', amount: 40, note: 'توصيل', payment_method: 'cash' }
});
const cashId = cash.json?.expense?.id;
check('a cash expense is accepted with an open shift', cash.status === 200, {
  status: cash.status, body: cash.json
});
check('the cash expense keeps its method', cash.json?.expense?.payment_method === 'cash', cash.json);

const movement = one(db, 'SELECT * FROM drawer_movements WHERE reference = ?', `expense:${cashId}`);
check('the cash expense writes one drawer movement', !!movement, movement);
check('the movement is a petty_expense on the open shift',
  movement?.kind === 'petty_expense' && movement?.shift_id === shiftId, movement);
check('the movement carries the amount', Number(movement?.amount) === 40, movement);

const current = await call('GET', '/api/shifts/current', { cookie });
check('the drawer total counts the expense', Number(current.json?.expected_cash) === 260, {
  expected: current.json?.expected_cash, body: current.json
});

/* ---------- 5. /api/state يحمل الحقول الجديدة ---------- */
const state = await call('GET', '/api/state', { cookie });
const todayRows = Array.isArray(state.json?.expenses_today) ? state.json.expenses_today : [];
const cashRow = todayRows.find(row => row.id === cashId);
const transferRow = todayRows.find(row => row.id === transfer.json?.expense?.id);
check('state lists the cash expense with its method',
  cashRow?.payment_method === 'cash' && cashRow?.recorded_by === 'admin', cashRow);
check('state lists the transfer expense with its method',
  transferRow?.payment_method === 'transfer', transferRow);

/* ---------- 6. الحذف ---------- */
const cashier = addCashier(db);
const cashierLogin = await call('POST', '/api/login', {
  body: { username: cashier.username, password: cashier.password }
});
const cashierCookie = loginCookie(cashier.username, cashier.password, cashierLogin);
check('the cashier logged in', !!cashierCookie, { status: cashierLogin.status });

const cashierDelete = await call('DELETE', `/api/expenses/${cashId}`, { cookie: cashierCookie });
check('a cashier cannot delete an expense', cashierDelete.status === 403, {
  status: cashierDelete.status, body: cashierDelete.json
});

const missing = await call('DELETE', '/api/expenses/999999', { cookie });
check('deleting an unknown expense is a 404', missing.status === 404, missing.status);

const managerDeleteTransfer = await call('DELETE', `/api/expenses/${transfer.json?.expense?.id}`, { cookie });
check('the manager deletes a transfer expense', managerDeleteTransfer.status === 200, {
  status: managerDeleteTransfer.status, body: managerDeleteTransfer.json
});

/* ---------- 7. إقفال الوردية يمنع حذف مصروفها ---------- */
const currentBefore = await call('GET', '/api/shifts/current', { cookie });
const expected = Number(currentBefore.json?.expected_cash);
const closed = await call('POST', `/api/shifts/${shiftId}/close`, {
  cookie, body: { counted_cash: expected, close_note: '' }
});
check('the shift closes with the counted cash', closed.status === 200, {
  status: closed.status, body: closed.json
});

const deleteAfterClose = await call('DELETE', `/api/expenses/${cashId}`, { cookie });
check('a cash expense of a closed shift cannot be deleted',
  deleteAfterClose.status === 409, { status: deleteAfterClose.status, body: deleteAfterClose.json });
check('the refusal names shift_closed', deleteAfterClose.json?.error === 'shift_closed', deleteAfterClose.json);
check('the expense is still there', !!one(db, 'SELECT id FROM expenses WHERE id = ?', cashId), cashId);
check('the drawer movement is still there',
  !!one(db, 'SELECT id FROM drawer_movements WHERE reference = ?', `expense:${cashId}`), cashId);

summary('35 — المصروفات اليومية');
