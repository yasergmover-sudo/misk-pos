// تحصيل كاش لفاتورة من وردية مقفولة: الفلوس بتدخل الدرج، ولازم يبقى ليها سطر
// في الملخص «تحصيلات من ورديات سابقة» — وإلا الفرق هيبان عجز وهو مش عجز.
import { freshDb, addProduct, addCustomer, check, summary, q, one } from './h.mjs';

const { db, call, cookie } = await freshDb('42');

const P = addProduct(db, { name: 'عود', stock_qty: 50, cost_per_unit: 10, sale_price: 100 });
const customer = addCustomer(db, 'عميل آجل');
const r2 = v => Math.round(Number(v || 0) * 100) / 100;

// ── وردية ١: فاتورة آجلة 100 (مدفوع 0) ثم إقفال ─────────────────────────
const s1 = await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 0 } });
check('shift 1 opened', s1.status === 200, { status: s1.status });

const credit = await call('POST', '/api/sales', {
  cookie,
  body: {
    payment_method: 'cash', paid: 0, customer_id: customer,
    items: [{ type: 'item', product_id: P, price: 100, qty: 1, unit: 'base' }]
  }
});
check('credit invoice created in shift 1', credit.status === 200, { status: credit.status, body: credit.json?.error });
const saleId = credit.json?.sale?.id;

const c1 = await call('POST', '/api/shifts/1/close', { cookie, body: { counted_cash: 0 } });
check('shift 1 closed with an empty drawer', c1.status === 200, { status: c1.status, body: c1.json });

// ── وردية ٢: تحصيل 100 كاش من فاتورة الوردية اللي فاتت ──────────────────
const s2 = await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 50 } });
check('shift 2 opened with 50', s2.status === 200, { status: s2.status });
const shift2 = one(db, "SELECT id FROM shifts WHERE status = 'open'");

const pay = await call('POST', `/api/sales/${saleId}/pay`, {
  cookie, body: { amount: 100, method: 'cash' }
});
check('cash collection accepted', pay.status === 200, { status: pay.status, body: pay.json?.error });

const movement = one(db, `
  SELECT kind, amount, reason FROM drawer_movements ORDER BY id DESC LIMIT 1
`);
check('the collection on an earlier shift invoice writes cash_in',
  movement?.kind === 'cash_in' && r2(movement.amount) === 100, movement);

const current = await call('GET', '/api/shifts/current', { cookie });
const expected = Number(current.json?.expected_cash ?? 0);
check('expected cash = 50 float + 100 collection = 150', expected === 150, { expected });

const close = await call('POST', `/api/shifts/${shift2.id}/close`, {
  cookie, body: { counted_cash: expected }
});
check('shift 2 closed', close.status === 200, { status: close.status, body: close.json });

const sum = close.json?.summary;
const comp = sum?.net_cash_components || {};

check('net_cash includes the old collection: 100', r2(sum?.net_cash) === 100, {
  net_cash: sum?.net_cash, components: comp
});
check('the summary shows a «previous shifts» row with 100',
  r2(comp.prior_collections) === 100, comp);
check('«داخل الدرج» does not double count it', r2(comp.cash_in_other) === 0, comp);
check('opening + net_cash = expected', r2(sum?.expected_cash_calc) === 150,
  { recalc: sum?.expected_cash_calc });
check('the difference is zero when the cashier counts 150',
  r2(sum?.cash?.difference) === 0, sum?.cash);

// الهوية: كاش + آجل + غير كاش = إجمالي مبيعات الوردية (الوردية دي مفيهاش مبيعات)
check('shift 2 has no sales of its own', r2(sum?.sales?.total) === 0, sum?.sales);

// الحساب التاني من الجداول
const sqlPrior = one(db, `
  SELECT COALESCE(SUM(cp.amount), 0) AS amount
  FROM customer_payments cp
  JOIN sales s ON s.id = cp.sale_id
  WHERE cp.method = 'cash' AND s.created_at < ?
`, sum?.opened_at);
check('SQL agrees on the previous-shift collection total', r2(sqlPrior.amount) === 100, sqlPrior);

// تحصيل كاش من غير وردية مفتوحة: بيتسجل على الفاتورة، ومفيش حركة درج
// (مفيش وردية تتحاسب على الفلوس دي) — السلوك القديم زي ما هو.
const fresh = await call('POST', '/api/sales', {
  cookie,
  body: {
    payment_method: 'cash', paid: 0, customer_id: customer,
    items: [{ type: 'item', product_id: P, price: 30, qty: 1, unit: 'base' }]
  }
});
const noShiftPay = await call('POST', `/api/sales/${fresh.json?.sale?.id}/pay`, {
  cookie, body: { amount: 30, method: 'cash' }
});
check('a cash collection with no open shift still records on the invoice',
  noShiftPay.status === 200, { status: noShiftPay.status, body: noShiftPay.json });
const drawerAfter = one(db, `SELECT COALESCE(SUM(amount),0) AS a FROM drawer_movements WHERE kind='cash_in'`);
check('and it writes no drawer movement', Number(drawerAfter.a) === 100, drawerAfter);

summary('تحصيل من وردية سابقة');
