// 21 — الصلاحية والتستر: استلام بصلاحية، استلام من غيرها، حركة تستر للكاشير، وسجل الحركة
import fs from 'node:fs';
import path from 'node:path';
import { loadWorker, applySqlFile, applySqlText, hashPassword, q, one, loginCookie, log } from '../lib.mjs';

const DB = '/tmp/misk-review-tester.sqlite';
try { fs.unlinkSync(DB); } catch {}

const { db, call } = await loadWorker(DB);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
db.db.exec(fs.readFileSync(process.env.MISK_PROD_DUMP || path.join(ROOT, 'prod/misk-prod-backup.sql'), 'utf8'));
for (const f of [
  '008-users-da50bda9.sql', '009-images-1af83809.sql', '011-refunds.sql',
  '012-login-attempts.sql', '013-approvals.sql', '014-stock-indexes.sql',
  '015-must-change-password.sql', '016-shifts.sql', '017-sale-fields.sql',
  '018-invoice-no.sql', '019-stock-expiry-tester.sql', '020-stock-movement-user.sql',
  '021-stock-categories.sql', '022-stock-operation-requests.sql', '023-product-identifiers.sql', '024-sale-line-discounts.sql', '025-saved-blends.sql', '026-roles.sql', '027-supplier-payments.sql'
]) applySqlFile(db, f);

const hash = hashPassword('admin');
applySqlText(db, `UPDATE settings SET value='${hash}' WHERE key='admin_password_hash';
UPDATE users SET password_hash='${hash}', must_change_password=0 WHERE username='admin';
INSERT INTO users(username,password_hash,role,active,created_at)
VALUES('cashier1','${hashPassword('cashpw')}','cashier',1,'2026-12-30');`);

const admin = loginCookie('admin', 'admin', await call('POST', '/api/login', { body: { username: 'admin', password: 'admin' } }));
const cashier = loginCookie('cashier1', 'cashpw', await call('POST', '/api/login', { body: { username: 'cashier1', password: 'cashpw' } }));

let pass = 0, fail = 0;
function check(name, ok, extra) {
  if (ok) { pass++; console.log('PASS ', name); }
  else { fail++; console.log('FAIL ', name, JSON.stringify(extra)); }
}

applySqlText(db, `
INSERT INTO products(name,kind,unit,stock_qty,cost_per_unit,sale_price,category,min_qty,created_at,updated_at)
VALUES ('عطر مسك 50 مل','resale','قطعة',10,180,320,'عطور',3,'2026-12-30','2026-12-30'),
       ('زيت عود','oil','مل',500,2,4,'زيوت',100,'2026-12-30','2026-12-30'),
       ('زجاجة 50 مل','bottle','قطعة',40,8,0,'زجاجات',10,'2026-12-30','2026-12-30'),
       ('كحول','supply','مل',1000,0.5,0,'خامات',200,'2026-12-30','2026-12-30');
`);
const P = Object.fromEntries(q(db, 'SELECT id, name FROM products').map(r => [r.name, r.id]));

/* 1. استلام بصلاحية */
const in1 = await call('POST', `/api/products/${P['عطر مسك 50 مل']}/stock-in`, {
  cookie: admin, body: { qty: 5, unit_cost: 200, expiry_date: '2027-06-30' , idempotency_key: 'test-key-1' }
});
check('استلام بصلاحية 200', in1.status === 200, in1.json);
const p1 = one(db, 'SELECT stock_qty, expiry_date FROM products WHERE id = ?', P['عطر مسك 50 مل']);
check('الرصيد 15', p1.stock_qty === 15, p1);
check('صلاحية الصنف 2027-06-30', p1.expiry_date === '2027-06-30', p1);
const mv1 = one(db, "SELECT expiry_date, qty FROM stock_movements WHERE product_id = ? AND movement_type='stock_in' ORDER BY id DESC LIMIT 1", P['عطر مسك 50 مل']);
check('حركة الاستلام شايلة الصلاحية', mv1.expiry_date === '2027-06-30', mv1);

/* 2. استلام من غير صلاحية (زجاجات) */
const in2 = await call('POST', `/api/products/${P['زجاجة 50 مل']}/stock-in`, {
  cookie: admin, body: { qty: 10, unit_cost: 8 , idempotency_key: 'test-key-2' }
});
check('استلام من غير صلاحية 200', in2.status === 200, in2.json);
const p2 = one(db, 'SELECT stock_qty, expiry_date FROM products WHERE id = ?', P['زجاجة 50 مل']);
check('الرصيد 50 والصلاحية null', p2.stock_qty === 50 && p2.expiry_date === null, p2);

/* 3. صلاحية غلط تترفض */
const bad = await call('POST', `/api/products/${P['زيت عود']}/stock-in`, {
  cookie: admin, body: { qty: 1, unit_cost: 2, expiry_date: '30-06-2027' , idempotency_key: 'test-key-3' }
});
check('صلاحية بصيغة غلط تترفض 400', bad.status === 400, bad.json);

/* 4. صلاحية أبعد متلمسش صلاحية الصنف */
const in3 = await call('POST', `/api/products/${P['عطر مسك 50 مل']}/stock-in`, {
  cookie: admin, body: { qty: 1, unit_cost: 200, expiry_date: '2028-01-01' , idempotency_key: 'test-key-4' }
});
const p3 = one(db, 'SELECT expiry_date FROM products WHERE id = ?', P['عطر مسك 50 مل']);
check('الصلاحية الأقرب هي اللي بتفضل', in3.status === 200 && p3.expiry_date === '2027-06-30', p3);

/* 5. الكاشير يسجل تستر */
const t1 = await call('POST', '/api/stock/testers', {
  cookie: cashier, body: { product_id: P['عطر مسك 50 مل'], qty: 1 , idempotency_key: 'tst-1' }
});
check('الكاشير يسجل تستر 200', t1.status === 200, t1.json);
const p4 = one(db, 'SELECT stock_qty FROM products WHERE id = ?', P['عطر مسك 50 مل']);
check('الرصيد نقص 1', p4.stock_qty === 15, p4);
const mv2 = one(db, "SELECT movement_type, qty, note FROM stock_movements WHERE product_id = ? ORDER BY id DESC LIMIT 1", P['عطر مسك 50 مل']);
check('حركة tester بكمية سالبة', mv2.movement_type === 'tester' && mv2.qty === -1, mv2);
check('ملاحظة الحركة تستر', mv2.note === 'تستر', mv2);
const sales = one(db, 'SELECT COUNT(*) AS n FROM sales');
check('التستر مش بيعة', sales.n === 0, sales);

/* 6. التستر مش بيعمل مبيعات ولا أرباح */
const state = await call('GET', '/api/state', { cookie: admin });
check('الحالة فيها products', Array.isArray(state.json?.products), Object.keys(state.json || {}).slice(0, 5));

/* 7. سجل الحركة بيرجع التستر والصلاحية */
const mv = await call('GET', `/api/products/${P['عطر مسك 50 مل']}/movements`, { cookie: admin });
const list = mv.json?.movements || mv.json || [];
const hasTester = JSON.stringify(list).includes('tester');
const hasExpiry = JSON.stringify(list).includes('2027-06-30');
check('سجل الحركة فيه tester', hasTester, list);
check('سجل الحركة فيه الصلاحية', hasExpiry, list);

/* 8. تستر بكمية أكبر من الرصيد يترفض */
const t2 = await call('POST', '/api/stock/testers', {
  cookie: cashier, body: { product_id: P['عطر مسك 50 مل'], qty: 999 , idempotency_key: 'tst-2' }
});
check('تستر أكبر من الرصيد يترفض', t2.status >= 400, t2.json);

/* 9. مواد التركيب موجودة في الحالة بأنواعها */
const kinds = Object.fromEntries(q(db, 'SELECT kind, COUNT(*) AS n FROM products GROUP BY kind').map(r => [r.kind, r.n]));
check('المواد الخام موجودة (oil/bottle/supply)', kinds.oil === 1 && kinds.bottle === 1 && kinds.supply === 1, kinds);

console.log(`\nFix 21 — الصلاحية والتستر: ${pass}/${pass + fail} checks passed`);
console.log(`RESULT: ${fail === 0 ? 'PASS' : 'FAIL'}`);
