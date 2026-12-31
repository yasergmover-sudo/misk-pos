// Fix 6 — opening stock must leave a movement, and only opening stock.
import { freshDb, addProduct, check, summary, q, one } from './h.mjs';

const { db, call, cookie } = await freshDb('06');

const base = {
  kind: 'resale', unit: 'قطعة', size_ml: null, category: '', min_qty: 0,
  pack_unit: '', pack_factor: 0, pack_price: 0, allow_pack_break: 0
};

// A new product with opening stock, a new product with none, and an existing one.
const existing = addProduct(db, { name: 'قديم', stock_qty: 7, cost_per_unit: 3, sale_price: 9 });

const res = await call('POST', '/api/state', {
  cookie,
  body: {
    settings: {},
    products: [
      { ...base, name: 'جديد بمخزون', stock_qty: 100, cost_per_unit: 5, sale_price: 12 },
      { ...base, name: 'جديد فاضي', stock_qty: 0, cost_per_unit: 4, sale_price: 10 },
      { ...base, id: existing, name: 'قديم', stock_qty: 7, cost_per_unit: 3, sale_price: 9 }
    ]
  }
});
check('save accepted', res.status === 200, { status: res.status, body: res.json });

const opened = one(db, "SELECT id FROM products WHERE name = 'جديد بمخزون'");
const empty = one(db, "SELECT id FROM products WHERE name = 'جديد فاضي'");
check('both products created', !!opened && !!empty, { opened, empty });

const movements = q(db,
  "SELECT product_id, movement_type, qty, unit_cost, reference_id, note FROM stock_movements WHERE movement_type = 'stock_in'");
check('exactly one opening movement', movements.length === 1, movements);

const m = movements[0];
check('movement belongs to the product with opening stock', m?.product_id === opened?.id, m);
check('movement qty is the opening stock (100)', m?.qty === 100, m);
check('movement unit cost is the product cost (5)', m?.unit_cost === 5, m);
check('movement reference names the product', m?.reference_id === `opening:${opened?.id}`, m);
check('movement note is رصيد افتتاحي', m?.note === 'رصيد افتتاحي', m);

// Saving the same products again must not create more opening movements.
await call('POST', '/api/state', {
  cookie,
  body: {
    settings: {},
    products: [
      { ...base, id: opened.id, name: 'جديد بمخزون', stock_qty: 100, cost_per_unit: 5, sale_price: 12 },
      { ...base, id: existing, name: 'قديم', stock_qty: 7, cost_per_unit: 3, sale_price: 9 }
    ]
  }
});
const after = q(db, "SELECT id FROM stock_movements WHERE movement_type = 'stock_in'");
check('re-saving creates no new opening movement', after.length === 1, after.length);

const stock = one(db, 'SELECT stock_qty FROM products WHERE id = ?', opened.id);
check('re-saving did not change the stock (still 100)', stock.stock_qty === 100, stock);

summary('Fix 6 — opening stock movement');
