// Fix 1 — purchase lines must attach to the purchase that created them.
// Two purchases written in the same millisecond must not cross-match, and
// receiving both must add each product's stock exactly once.
import { freshDb, addProduct, check, summary, freezeTime, unfreezeTime, q, one } from './h.mjs';

const { db, call, cookie } = await freshDb('01');
const X = addProduct(db, { name: 'X', cost_per_unit: 10, sale_price: 20 });
const Y = addProduct(db, { name: 'Y', cost_per_unit: 7, sale_price: 15 });

freezeTime('2026-12-30T10:00:00.000Z');

const p1 = await call('POST', '/api/purchases', {
  cookie, body: { items: [{ product_id: X, qty: 5, unit_cost: 10 }] }
});
const p2 = await call('POST', '/api/purchases', {
  cookie, body: { items: [{ product_id: Y, qty: 7, unit_cost: 7 }] }
});

unfreezeTime();

const id1 = p1.json?.purchase?.id;
const id2 = p2.json?.purchase?.id;

check('both purchases created', p1.status === 200 && p2.status === 200, {
  s1: p1.status, s2: p2.status, id1, id2
});
check('two distinct purchases', id1 && id2 && id1 !== id2, { id1, id2 });

const lines1 = q(db, 'SELECT product_id, qty FROM purchase_items WHERE purchase_id = ? ORDER BY id', id1);
const lines2 = q(db, 'SELECT product_id, qty FROM purchase_items WHERE purchase_id = ? ORDER BY id', id2);

check('purchase 1 holds only its own line', lines1.length === 1 && lines1[0].product_id === X, lines1);
check('purchase 2 holds only its own line', lines2.length === 1 && lines2[0].product_id === Y, lines2);

const r1 = await call('POST', `/api/purchases/${id1}/receive`, { cookie });
const r2 = await call('POST', `/api/purchases/${id2}/receive`, { cookie });

const sx = one(db, 'SELECT stock_qty FROM products WHERE id = ?', X);
const sy = one(db, 'SELECT stock_qty FROM products WHERE id = ?', Y);

check('receive both succeeded', r1.status === 200 && r2.status === 200, { s1: r1.status, s2: r2.status });
check('X stock is 5 (added once)', sx?.stock_qty === 5, sx);
check('Y stock is 7 (added once)', sy?.stock_qty === 7, sy);

summary('Fix 1 — purchase lines');
