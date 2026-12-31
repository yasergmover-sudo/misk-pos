// Fix 2 — a return must not rewrite what was actually paid.
// Cash sale: paid stays as collected and the money handed back is recorded.
// Credit sale: paid stays as collected, the outstanding drops by the return.
import { freshDb, addProduct, addCustomer, check, summary, q, one } from './h.mjs';

const { db, call, cookie } = await freshDb('02');

// قرار المنتج (2026-12-31): المرتجع الكاش بيطلب وردية مفتوحة زي المصروف الكاش.
await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 0 } });
const P = addProduct(db, { name: 'بخور', stock_qty: 10, cost_per_unit: 20, sale_price: 50 });

/* ---------------- cash sale ---------------- */
const cash = await call('POST', '/api/sales', {
  cookie,
  body: { items: [{ type: 'item', product_id: P, price: 50, qty: 2, unit: 'base' }] }
});
const cashId = cash.json?.sale?.id;
const cashItem = one(db, 'SELECT id FROM sale_items WHERE sale_id = ?', cashId);

const ret = await call('POST', '/api/returns', {
  cookie,
  body: { sale_id: cashId, reason: 'عيب', items: [{ sale_item_id: cashItem.id, qty: 1 }] }
});
check('cash return accepted', ret.status === 200, { status: ret.status, body: ret.json });

const after = one(db, 'SELECT total, paid, remaining FROM sales WHERE id = ?', cashId);
check('cash sale keeps paid = 100', after.paid === 100, after);
check('cash sale keeps remaining = 0', after.remaining === 0, after);

const refundTable = one(db, "SELECT name FROM sqlite_master WHERE type='table' AND name='refunds'");
check('refunds table exists', !!refundTable, refundTable);

if (refundTable) {
  const refund = one(db, 'SELECT sale_id, return_id, amount, method FROM refunds WHERE sale_id = ?', cashId);
  check('cash refund of 50 recorded', !!refund && refund.amount === 50, refund);
}

/* ---------------- credit sale ---------------- */
const C = addCustomer(db, 'أحمد');
const credit = await call('POST', '/api/sales', {
  cookie,
  body: {
    customer_id: C, paid: 40,
    items: [{ type: 'item', product_id: P, price: 50, qty: 2, unit: 'base' }]
  }
});
const creditId = credit.json?.sale?.id;
const creditItem = one(db, 'SELECT id FROM sale_items WHERE sale_id = ?', creditId);

const cret = await call('POST', '/api/returns', {
  cookie,
  body: { sale_id: creditId, reason: 'مرتجع', items: [{ sale_item_id: creditItem.id, qty: 1 }] }
});
check('credit return accepted', cret.status === 200, { status: cret.status, body: cret.json });

const cAfter = one(db, 'SELECT total, paid, remaining FROM sales WHERE id = ?', creditId);
check('credit sale keeps paid = 40', cAfter.paid === 40, cAfter);
check('credit sale remaining = 10 after 50 return', cAfter.remaining === 10, cAfter);

const balance = one(db, 'SELECT balance FROM customers WHERE id = ?', C);
check('customer balance = 10', balance.balance === 10, balance);

summary('Fix 2 — return refunds');
