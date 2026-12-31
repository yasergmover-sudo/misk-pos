// Fix 3 — a purchase discount must reach the inventory cost.
// 10 units at 10 with a 20 discount = 80 paid, so the stock is worth 80:
// average cost 8 per unit, and the movement records that same unit cost.
import { freshDb, addProduct, check, summary, q, one } from './h.mjs';

const { db, call, cookie } = await freshDb('03');
const P = addProduct(db, { name: 'زيت', kind: 'resale', unit: 'قطعة', stock_qty: 0, cost_per_unit: 0, sale_price: 4 });

const purchase = await call('POST', '/api/purchases', {
  cookie,
  body: {
    items: [{ product_id: P, qty: 10, unit_cost: 10 }],
    discount: 20
  }
});
const pid = purchase.json?.purchase?.id;
check('purchase created', purchase.status === 200 && !!pid, { status: purchase.status, body: purchase.json });
check('purchase total is 80', purchase.json?.purchase?.total === 80, purchase.json?.purchase);

const rec = await call('POST', `/api/purchases/${pid}/receive`, { cookie });
check('received', rec.status === 200, { status: rec.status, body: rec.json });

const product = one(db, 'SELECT stock_qty, cost_per_unit, avg_cost, last_cost FROM products WHERE id = ?', P);
check('stock 10', product.stock_qty === 10, product);
check('avg_cost is 8 (discount spread over the units)', product.avg_cost === 8, product);
check('stock value is 80', Math.round(product.stock_qty * product.avg_cost * 100) / 100 === 80, {
  value: product.stock_qty * product.avg_cost
});

const movement = one(db,
  "SELECT qty, unit_cost FROM stock_movements WHERE product_id = ? AND movement_type = 'purchase' ORDER BY id DESC LIMIT 1", P);
check('movement unit_cost is 8', movement?.unit_cost === 8, movement);

// A sale right after must cost 8 per unit, so profit is not overstated.
const sale = await call('POST', '/api/sales', {
  cookie, body: { items: [{ type: 'item', product_id: P, price: 4, qty: 10, unit: 'base' }] }
});
check('sale total cost is 80', sale.json?.sale?.cost === 80, sale.json?.sale);
check('sale profit is -40 (10 units sold at 4, cost 8)',
  sale.json?.sale?.profit === -40, sale.json?.sale);

// Partial receive keeps the same effective unit cost.
const P2 = addProduct(db, { name: 'زيت٢', kind: 'resale', unit: 'قطعة', stock_qty: 0, cost_per_unit: 0, sale_price: 4 });
const p2 = await call('POST', '/api/purchases', {
  cookie, body: { items: [{ product_id: P2, qty: 4, unit_cost: 25 }], discount: 10 }
});
const pid2 = p2.json?.purchase?.id;
const items = q(db, 'SELECT id FROM purchase_items WHERE purchase_id = ?', pid2);
await call('POST', `/api/purchases/${pid2}/receive`, {
  cookie, body: { items: [{ id: items[0].id, qty: 2 }] }
});
const prod2 = one(db, 'SELECT stock_qty, avg_cost FROM products WHERE id = ?', P2);
// 4 x 25 = 100, discount 10 -> 90 for 4 units -> 22.5 each; receiving 2 costs 45
check('partial receive uses discounted unit cost 22.5', prod2.avg_cost === 22.5, prod2);

summary('Fix 3 — purchase discount cost');
