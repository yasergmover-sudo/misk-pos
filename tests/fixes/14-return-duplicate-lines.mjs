// Audit finding A2 — a return request that names the same sale line twice
// returns more than was sold. Found by ChatGPT's money-path audit, reproduced here.
import { freshDb, addProduct, check, summary, one, q } from './h.mjs';

const { db, call, cookie } = await freshDb('14');
const P = addProduct(db, { name: 'عود', stock_qty: 10, cost_per_unit: 10, sale_price: 20 });
const sale = await call('POST', '/api/sales', {
  cookie, body: { items: [{ type: 'item', product_id: P, price: 20, qty: 5, unit: 'base' }] }
});
const saleId = sale.json?.sale?.id;
const item = one(db, 'SELECT id FROM sale_items WHERE sale_id = ?', saleId);

const dup = await call('POST', '/api/returns', {
  cookie,
  body: {
    sale_id: saleId,
    reason: 'إرجاع',
    items: [{ sale_item_id: item.id, qty: 5 }, { sale_item_id: item.id, qty: 5 }]
  }
});
check('a return of more than was sold is refused', dup.status === 409, { status: dup.status, body: dup.json });

const returned = one(db, 'SELECT COALESCE(SUM(qty), 0) AS q FROM return_items WHERE sale_item_id = ?', item.id);
check('nothing beyond the sold quantity is recorded', returned.q <= 5, returned);

const stock = one(db, 'SELECT stock_qty FROM products WHERE id = ?', P);
check('stock never exceeds what the shop actually had (5)', stock.stock_qty <= 5, stock);

// The same guard must hold for a second request after a legitimate partial return.
await call('POST', '/api/returns', {
  cookie, body: { sale_id: saleId, reason: 'جزئي', items: [{ sale_item_id: item.id, qty: 2 }] }
});
const second = await call('POST', '/api/returns', {
  cookie, body: { sale_id: saleId, reason: 'باقي', items: [{ sale_item_id: item.id, qty: 4 }] }
});
check('a later return cannot exceed what remains (3)', second.status === 409, { status: second.status });
const total = one(db, 'SELECT COALESCE(SUM(qty), 0) AS q FROM return_items WHERE sale_item_id = ?', item.id);
check('total returned never passes the sold quantity', total.q <= 5, total);

summary('Audit A2 — duplicate return lines');
