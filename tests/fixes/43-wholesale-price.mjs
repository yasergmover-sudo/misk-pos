// 43 — سعر الجملة: عمود جديد إضافي على products، بيتحفظ ويرجع في /api/state،
//     والصنف اللي من غير سعر جملة يفضل null، والسالب يترفض.
import { freshDb, check, summary, q } from './h.mjs';

const { db, call, cookie } = await freshDb('43');

const cols = q(db, "PRAGMA table_info(products)").map(c => c.name);
check('عمود wholesale_price موجود', cols.includes('wholesale_price'), { cols: cols.slice(-4) });

const prod = (name, wholesale, stock = 5) => ({
  name, kind: 'resale', unit: 'قطعة', stock_qty: stock, cost_per_unit: 40, sale_price: 120,
  wholesale_price: wholesale, size_ml: 50, category: '', min_qty: 0,
  pack_unit: '', pack_factor: 0, pack_price: 0, allow_pack_break: 0
});

const withPrice = await call('POST', '/api/state', {
  cookie,
  body: { settings: { shop_name: 'مسك' }, products: [prod('عود كمبودي', 85)] }
});
check('حفظ صنف بسعر جملة', withPrice.status === 200, { status: withPrice.status, body: withPrice.json?.error });

const without = await call('POST', '/api/state', {
  cookie,
  body: { settings: { shop_name: 'مسك' }, products: [prod('مسك أبيض', null, 3)] }
});
check('حفظ صنف من غير سعر جملة', without.status === 200, { status: without.status, body: without.json?.error });

const state = await call('GET', '/api/state', { cookie });
const a = (state.json.products || []).find(p => p.name === 'عود كمبودي');
const b = (state.json.products || []).find(p => p.name === 'مسك أبيض');
check('/api/state بيرجع سعر الجملة', Number(a?.wholesale_price) === 85, { got: a?.wholesale_price });
check('الصنف اللي من غير سعر جملة بيرجع null', b && b.wholesale_price === null, { got: b?.wholesale_price });

const row = q(db, "SELECT wholesale_price FROM products WHERE name = 'عود كمبودي'")[0];
check('محفوظ في القاعدة', Number(row?.wholesale_price) === 85, row);

const negative = await call('POST', '/api/state', {
  cookie,
  body: { settings: { shop_name: 'مسك' }, products: [prod('صنف سالب', -5, 1)] }
});
check('سعر جملة سالب يترفض', negative.status !== 200, { status: negative.status, body: negative.json });
const bad = q(db, "SELECT id FROM products WHERE name = 'صنف سالب'");
check('الصنف السالب ما اتحفظش', bad.length === 0, { rows: bad.length });

summary('Fix 43 — wholesale price');
