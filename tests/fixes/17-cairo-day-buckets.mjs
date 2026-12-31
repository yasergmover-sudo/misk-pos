// Audit finding A5 — the day buckets must follow Africa/Cairo like the rest of the app.
// A sale at 00:30 Cairo time is 22:30 UTC the day before and belongs to the Cairo day.
import { freshDb, addProduct, check, summary, q, one } from './h.mjs';

const { db, call, cookie } = await freshDb('17');
const P = addProduct(db, { name: 'عود', stock_qty: 10, cost_per_unit: 10, sale_price: 20 });

const sale = await call('POST', '/api/sales', {
  cookie, body: { items: [{ type: 'item', product_id: P, price: 20, qty: 1, unit: 'base' }] }
});
const saleId = sale.json.sale.id;

// 2026-12-30 22:30 UTC === 2026-12-30 00:30 Cairo
db.db.prepare('UPDATE sales SET created_at = ? WHERE id = ?').run('2026-12-29T22:30:00.000Z', saleId);

const state = await call('GET', '/api/state', { cookie });
const days = state.json?.days || [];
check('the state call works', state.status === 200, { status: state.status });
check('the sale counts on the Cairo day (2026-12-30)', days.includes('2026-12-30'), days);
check('the sale does not count on the UTC day (2026-12-29)', !days.includes('2026-12-29'), days);

summary('Audit A5 — Cairo day buckets');
