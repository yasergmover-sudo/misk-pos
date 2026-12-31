// Fix 7 — "نفد من المخزون" must count products with no stock, not sales.
import { freshDb, addProduct, check, summary, q, one } from './h.mjs';

const { db, call, cookie } = await freshDb('07');
const A = addProduct(db, { name: 'أ', stock_qty: 10, cost_per_unit: 10, sale_price: 20 });
const B = addProduct(db, { name: 'ب', stock_qty: 10, cost_per_unit: 10, sale_price: 20 });
const C = addProduct(db, { name: 'ج', stock_qty: 0, cost_per_unit: 10, sale_price: 20 });

// Three sales, and one product emptied by a sale.
for (let i = 0; i < 3; i += 1) {
  await call('POST', '/api/sales', {
    cookie, body: { items: [{ type: 'item', product_id: A, price: 20, qty: 2, unit: 'base' }] }
  });
}
await call('POST', '/api/sales', {
  cookie, body: { items: [{ type: 'item', product_id: B, price: 20, qty: 10, unit: 'base' }] }
});

const report = await call('GET', '/api/reports', { cookie });
check('report ok', report.status === 200, { status: report.status });

const emptyProducts = q(db, 'SELECT id FROM products WHERE stock_qty <= 0');
check('two products are empty', emptyProducts.length === 2, emptyProducts.length);
check('out_count is the number of empty products (2)',
  report.json?.stock?.out_count === 2, report.json?.stock);

summary('Fix 7 — out of stock count');
