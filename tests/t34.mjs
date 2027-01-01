// استرجاع غلط لازم يكون راجع.
// السيناريو: محل شغال فيه فاتورة ودفعة وعميل. حد استرجع نسخة قديمة (فاضية)
// بالغلط. نسخة الأمان اللي بتتاخد قبل الاسترجاع لازم ترجّع الفاتورة والعميل
// والدفعة، وسجل المراجعة لازم يفضل موجود بعد الاسترجاع.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
import { buildDatabase } from './migrate.mjs';

const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('../server/worker.js', import.meta.url).href;

let failures = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : ' — ' + detail}`);
  if (!ok) failures += 1;
}

function freshEnv(path) {
  try { fs.unlinkSync(path); } catch {}
  const db = new D1(path);
  buildDatabase(db.db);
  return { db, env: makeEnv(db) };
}

/* قاعدة المحل الشغال */
const shop = freshEnv('/tmp/misk-t34.sqlite');
/* قاعدة فاضية — النسخة القديمة اللي هتترجع بالغلط */
const old = freshEnv('/tmp/misk-t34-old.sqlite');

const worker = (await import(W + '?l=' + Date.now())).default;

async function call(env, m, p, { cookie, body } = {}) {
  const h = {};
  if (cookie) h.Cookie = cookie;
  let b;
  if (body !== undefined) { h['content-type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await worker.fetch(new Request('https://misk.test' + p, { method: m, headers: h, body: b }), env);
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, json: j, headers: r.headers };
}

const now = new Date().toISOString();
function seedUsers(db) {
  const roles = Object.fromEntries(db.db.prepare('SELECT id,name FROM roles').all().map(r => [r.name, r.id]));
  const first = db.db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get();
  db.db.prepare("UPDATE users SET username='mgr', password_hash=?, role='manager', active=1, must_change_password=0 WHERE id=?")
    .run(hashPassword('testpass1'), first.id);
  db.db.prepare('DELETE FROM user_roles WHERE user_id=?').run(first.id);
  db.db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?,?)').run(first.id, roles.manager);
  return first.id;
}
seedUsers(shop.db);
seedUsers(old.db);

const lm = await call(shop.env, 'POST', '/api/login', { body: { username: 'mgr', password: 'testpass1' } });
const cookie = (lm.headers.get('set-cookie') || '').split(';')[0];
check('دخول المدير', lm.status === 200, lm.status);
await call(shop.env, 'POST', '/api/shifts/open', { cookie, body: { opening_float: 500 } });

const pid = Number(shop.db.db.prepare(
  `INSERT INTO products (name,kind,unit,stock_qty,cost_per_unit,avg_cost,sale_price,category,min_qty,pack_unit,pack_factor,pack_price,allow_pack_break,created_at,updated_at,active)
   VALUES ('مسك الغزال','resale','قطعة',50,40,40,150,'عطور',0,'',0,0,0,?,?,1)`
).run(now, now).lastInsertRowid);

/* لوجو المحل (BLOB في جدول branding) — لازم يرجع زي ما هو */
const logoBytes = new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 9, 9]);
shop.db.db.prepare('INSERT INTO branding (id, mime, bytes, rev, updated_at) VALUES (1,?,?,?,?)')
  .run('image/jpeg', logoBytes, 'rev-logo-1', now);

/* صورة صنف (BLOB) — لازم ترجع زي ما هي */
const imageBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 2, 3, 250, 251, 252]);
shop.db.db.prepare('INSERT INTO product_images (product_id, mime, bytes, rev, updated_at) VALUES (?,?,?,?,?)')
  .run(String(pid), 'image/png', imageBytes, 'rev1', now);

const cust = await call(shop.env, 'POST', '/api/customers', { cookie, body: { name: 'عميل الرجوع', phone: '01000001111' } });
const cid = cust.json.customer?.id ?? cust.json.id;
check('عميل اتضاف', Number.isFinite(Number(cid)) && Number(cid) > 0, JSON.stringify(cust.json).slice(0, 80));

/* فاتورة آجلة + دفعة جزئية = عميل + دفعة + فاتورة */
const sale = await call(shop.env, 'POST', '/api/sales', {
  cookie,
  body: {
    items: [{ type: 'item', product_id: pid, qty: 2, price: 150, discount: { mode: 'amount', value: 0 } }],
    payment_method: 'cash',
    customer_id: Number(cid),
    paid: 100
  }
});
check('فاتورة آجلة', sale.status === 200 || sale.status === 201, `${sale.status} ${JSON.stringify(sale.json).slice(0, 100)}`);
const saleId = sale.json?.sale?.id ?? null;
const saleNo = shop.db.db.prepare('SELECT invoice_no FROM sales WHERE id=?').get(saleId)?.invoice_no ?? null;

const pay = await call(shop.env, 'POST', `/api/sales/${saleId}/pay`, { cookie, body: { amount: 50, method: 'cash' } });
check('دفعة على الفاتورة', pay.status === 200, `${pay.status} ${JSON.stringify(pay.json).slice(0, 90)}`);

function counts(db) {
  const one = sql => Number(db.prepare(sql).get().n);
  return {
    sales: one('SELECT COUNT(*) n FROM sales'),
    saleItems: one('SELECT COUNT(*) n FROM sale_items'),
    customers: one('SELECT COUNT(*) n FROM customers'),
    payments: one('SELECT COUNT(*) n FROM customer_payments'),
    movements: one('SELECT COUNT(*) n FROM stock_movements'),
    images: one('SELECT COUNT(*) n FROM product_images'),
    balance: Number(db.prepare('SELECT COALESCE(SUM(balance),0) b FROM customers').get().b),
    saleTotal: Number(db.prepare('SELECT COALESCE(SUM(total),0) t FROM sales').get().t),
    salePaid: Number(db.prepare('SELECT COALESCE(SUM(paid),0) p FROM sales').get().p)
  };
}

const before = counts(shop.db.db);
const auditBefore = Number(shop.db.db.prepare('SELECT COUNT(*) n FROM audit_log').get().n);
const imageBefore = shop.db.db.prepare('SELECT bytes FROM product_images WHERE product_id=?').get(String(pid)).bytes;

check('قبل الاسترجاع: فاتورة ودفعة وعميل موجودين',
  before.sales === 1 && before.payments === 2 && before.customers === 1 && before.salePaid === 150,
  JSON.stringify(before));

/* النسخة القديمة: قاعدة فاضية — التصدير بتاعها هو اللي هيترجع بالغلط */
const oldLogin = await call(old.env, 'POST', '/api/login', { body: { username: 'mgr', password: 'testpass1' } });
const oldCookie = (oldLogin.headers.get('set-cookie') || '').split(';')[0];
const oldExport = await call(old.env, 'GET', '/api/backup/export', { cookie: oldCookie });
check('النسخة القديمة اتقرأت', oldExport.status === 200 && Object.keys(oldExport.json.tables || {}).length > 0,
  `${oldExport.status} ${Object.keys(oldExport.json.tables || {}).length} جدول`);
check('النسخة القديمة فاضية من الفواتير',
  (oldExport.json.tables.sales || []).length === 0 && (oldExport.json.tables.customers || []).length === 0);

console.log('\n== استرجاع غلط');
const wrong = await call(shop.env, 'POST', '/api/backup/restore', { cookie, body: { confirm: 'استرجاع', data: oldExport.json } });
check('الاسترجاع الغلط اتنفذ', wrong.status === 200, `${wrong.status} ${JSON.stringify(wrong.json).slice(0, 120)}`);

const wiped = counts(shop.db.db);
check('الاسترجاع الغلط مسح الفواتير والعميل والدفعات',
  wiped.sales === 0 && wiped.customers === 0 && wiped.payments === 0,
  JSON.stringify(wiped));
check('الاسترجاع الغلط مسح اللوجو كمان (اللوجو بقى جوه نطاق النسخة)',
  Number(shop.db.db.prepare('SELECT COUNT(*) n FROM branding').get().n) === 0,
  shop.db.db.prepare('SELECT COUNT(*) n FROM branding').get().n);

const auditAfterRestore = Number(shop.db.db.prepare('SELECT COUNT(*) n FROM audit_log').get().n);
check('سجل المراجعة عاش بعد الاسترجاع (مش اتمسح)',
  auditAfterRestore > auditBefore,
  `${auditBefore} -> ${auditAfterRestore}`);
check('الاسترجاع نفسه اتسجل في السجل',
  shop.db.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='backup.restore'").get().n === 1);
check('صفوف الدخول اللي قبل الاسترجاع لسه موجودة',
  shop.db.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='auth.login'").get().n >= 1);

console.log('\n== رجوع من نسخة الأمان');
const snapList = await call(shop.env, 'GET', '/api/backup/snapshots', { cookie });
const snapId = snapList.json?.items?.[0]?.id;
check('نسخة الأمان اتكتبت قبل الاسترجاع',
  !!snapId && snapList.json.items[0].kind === 'full',
  JSON.stringify(snapList.json?.items?.[0] || null));
check('نسخة الأمان فيها الفاتورة والعميل والدفعة',
  Number(snapList.json?.items?.[0]?.rows) >= before.sales + before.customers + before.payments,
  snapList.json?.items?.[0]?.rows);

const noConfirm = await call(shop.env, 'POST', `/api/backup/snapshots/${snapId}/restore`, { cookie, body: {} });
check('الرجوع من غير كلمة التأكيد -> 400', noConfirm.status === 400 && noConfirm.json?.error === 'confirm_required',
  `${noConfirm.status} ${JSON.stringify(noConfirm.json)}`);

const recovered = await call(shop.env, 'POST', `/api/backup/snapshots/${snapId}/restore`, { cookie, body: { confirm: 'استرجاع' } });
check('الرجوع من نسخة الأمان نجح', recovered.status === 200 && recovered.json.partial === false,
  `${recovered.status} ${JSON.stringify(recovered.json).slice(0, 140)}`);

const after = counts(shop.db.db);
check('الفاتورة رجعت', after.sales === before.sales && after.saleItems === before.saleItems,
  `sales ${after.sales}/${before.sales} items ${after.saleItems}/${before.saleItems}`);
check('العميل رجع', after.customers === before.customers, `${after.customers}/${before.customers}`);
check('الدفعات رجعت', after.payments === before.payments, `${after.payments}/${before.payments}`);
check('إجمالي الفاتورة والمدفوع رجعوا بالمليم',
  after.saleTotal === before.saleTotal && after.salePaid === before.salePaid,
  `total ${after.saleTotal}/${before.saleTotal} paid ${after.salePaid}/${before.salePaid}`);
check('رصيد العميل رجع', after.balance === before.balance, `${after.balance}/${before.balance}`);
check('حركات المخزون رجعت', after.movements === before.movements, `${after.movements}/${before.movements}`);

const imageAfter = shop.db.db.prepare('SELECT bytes FROM product_images WHERE product_id=?').get(String(pid))?.bytes;
const logoAfter = shop.db.db.prepare('SELECT bytes, rev FROM branding WHERE id=1').get();
check('لوجو المحل رجع بايت بايت بعد الرجوع',
  logoAfter && logoAfter.bytes && logoAfter.bytes.length === logoBytes.length
    && Array.from(logoAfter.bytes).every((b, i) => b === logoBytes[i])
    && logoAfter.rev === 'rev-logo-1',
  logoAfter ? `${logoAfter.bytes?.length} بايت rev=${logoAfter.rev}` : 'مفيش صف');

check('صورة الصنف (BLOB) رجعت بايت بايت',
  imageAfter && imageAfter.length === imageBytes.length && Array.from(imageAfter).every((b, i) => b === imageBytes[i]),
  imageAfter ? `${imageAfter.length} بايت` : 'مفيش صف');

check('سجل المراجعة كمل بعده (الرجوع نفسه اتسجل)',
  shop.db.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='backup.recover'").get().n === 1);
check('الاسترجاع الغلط لسه مسجل في السجل بعد الرجوع',
  shop.db.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='backup.restore'").get().n === 1);

/* الفاتورة اللي رجعت لازم تتقرأ من الـAPI كأنها ما اتلمستش */
const readBack = await call(shop.env, 'GET', `/api/sales/${saleId}`, { cookie });
check('الفاتورة الراجعة بتتقرأ من الـAPI بنفس رقم الفاتورة',
  readBack.status === 200
    && String(readBack.json?.sale?.id ?? '') === String(saleId)
    && Number(readBack.json?.sale?.invoice_no) === Number(saleNo)
    && Number(readBack.json?.sale?.total) === 300,
  `${readBack.status} id=${readBack.json?.sale?.id} no=${readBack.json?.sale?.invoice_no}/${saleNo}`);

console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} t34 (${failures} فشل)`);
process.exit(failures === 0 ? 0 : 1);
