// Fix 5 — editing a product's cost must change the cost used by later sales,
// and saving a product without changing the cost must not wipe the weighted
// average that purchases built.
import { freshDb, addProduct, check, summary, q, one } from './h.mjs';

const { db, call, cookie } = await freshDb('05');
const P = addProduct(db, { name: 'مسك', kind: 'resale', unit: 'قطعة', stock_qty: 10, cost_per_unit: 40, sale_price: 100 });
db.db.prepare('UPDATE products SET avg_cost = 40, last_cost = 40 WHERE id = ?').run(P);

function productPayload(cost) {
  return {
    settings: {},
    products: [{
      id: P, name: 'مسك', kind: 'resale', unit: 'قطعة',
      stock_qty: 10, cost_per_unit: cost, sale_price: 100,
      size_ml: null, category: '', min_qty: 0,
      pack_unit: '', pack_factor: 0, pack_price: 0, allow_pack_break: 0
    }]
  };
}

// Saving without touching the cost keeps the weighted average.
db.db.prepare('UPDATE products SET avg_cost = 43.5 WHERE id = ?').run(P);
await call('POST', '/api/state', { cookie, body: productPayload(40) });
const untouched = one(db, 'SELECT cost_per_unit, avg_cost FROM products WHERE id = ?', P);
check('unchanged cost keeps avg_cost 43.5', untouched.avg_cost === 43.5, untouched);

// Editing the cost to 70 must change what the next sale costs.
const edit = await call('POST', '/api/state', { cookie, body: productPayload(70) });
check('save accepted', edit.status === 200, { status: edit.status, body: edit.json });

const edited = one(db, 'SELECT cost_per_unit, avg_cost FROM products WHERE id = ?', P);
check('cost_per_unit is 70', edited.cost_per_unit === 70, edited);
check('avg_cost follows the edit (70)', edited.avg_cost === 70, edited);

const sale = await call('POST', '/api/sales', {
  cookie, body: { items: [{ type: 'item', product_id: P, price: 100, qty: 1, unit: 'base' }] }
});
check('sale cost is 70', sale.json?.sale?.cost === 70, sale.json?.sale);
check('sale profit is 30', sale.json?.sale?.profit === 30, sale.json?.sale);

summary('Fix 5 — cost edit');
