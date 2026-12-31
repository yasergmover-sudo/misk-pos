// 45 — ملاحظة المرتجع: عمود جديد إضافي، بتتخزن وترجع في /api/returns.
import { freshDb, addProduct, check, summary, q } from './h.mjs';

const { db, call, cookie } = await freshDb('45');

// قرار المنتج (2026-12-31): المرتجع الكاش بيطلب وردية مفتوحة زي المصروف الكاش.
await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 0 } });

const cols = q(db, 'PRAGMA table_info(returns)').map(c => c.name);
check('عمود note موجود في returns', cols.includes('note'), { cols });

const P = addProduct(db, { name: 'عود', stock_qty: 20, cost_per_unit: 40, sale_price: 100 });
const sale = (await call('POST', '/api/sales', { cookie, body: {
  items: [{ type: 'item', product_id: P, price: 100, qty: 2, unit: 'base' }],
  discount: 0, payment_method: 'cash' } })).json.sale;
const line = q(db, 'SELECT id FROM sale_items WHERE sale_id = ?', sale.id)[0];

const note = 'العميل رجع العبوة مفتوحة';
const ret = await call('POST', '/api/returns', { cookie, body: {
  sale_id: sale.id, reason: 'عيب', note, items: [{ sale_item_id: line.id, qty: 1 }] } });
check('المرتجع اتحفظ', ret.status === 200, { status: ret.status, body: ret.json?.error });
check('الملاحظة رجعت في الرد', ret.json?.return?.note === note, { got: ret.json?.return?.note });

const row = q(db, 'SELECT note FROM returns WHERE id = ?', ret.json.return.id)[0];
check('الملاحظة محفوظة في القاعدة', row?.note === note, row);

const list = await call('GET', '/api/returns?limit=5', { cookie });
const first = (list.json.returns || [])[0];
check('/api/returns بيرجع note', first?.note === note, { got: first?.note });

// مرتجع من غير ملاحظة → ''
const P2 = addProduct(db, { name: 'مسك', stock_qty: 10, cost_per_unit: 20, sale_price: 50 });
const sale2 = (await call('POST', '/api/sales', { cookie, body: {
  items: [{ type: 'item', product_id: P2, price: 50, qty: 1, unit: 'base' }],
  discount: 0, payment_method: 'cash' } })).json.sale;
const line2 = q(db, 'SELECT id FROM sale_items WHERE sale_id = ?', sale2.id)[0];
const ret2 = await call('POST', '/api/returns', { cookie, body: {
  sale_id: sale2.id, reason: 'صلاحية', items: [{ sale_item_id: line2.id, qty: 1 }] } });
check('مرتجع من غير ملاحظة = نص فاضي', ret2.json?.return?.note === '', { got: ret2.json?.return?.note });

summary('Fix 45 — return note');
