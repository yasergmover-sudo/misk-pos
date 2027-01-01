// اللي المراجع لقطه في حزمة ٣٧: سجل مراجعة بيكتب كذب، فاتورة شبح بعد
// الاسترجاع، وصنف جديد مش بيتسجل في محل كبير. + استرجاع فاشل في النص.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
import { buildDatabase } from './migrate.mjs';

const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('../server/worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t35.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
buildDatabase(db.db);
const env = makeEnv(db);
const worker = (await import(W + '?l=' + Date.now())).default;

let failures = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : ' — ' + detail}`);
  if (!ok) failures += 1;
}

async function call(m, p, { cookie, body } = {}) {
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
const roles = Object.fromEntries(db.db.prepare('SELECT id,name FROM roles').all().map(r => [r.name, r.id]));
const uid = db.db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get().id;
db.db.prepare("UPDATE users SET username='admin', password_hash=?, role='manager', active=1, must_change_password=0 WHERE id=?")
  .run(hashPassword('testpass1'), uid);
db.db.prepare('DELETE FROM user_roles WHERE user_id=?').run(uid);
db.db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?,?)').run(uid, roles.manager);

const lg = await call('POST', '/api/login', { body: { username: 'admin', password: 'testpass1' } });
const cookie = (lg.headers.get('set-cookie') || '').split(';')[0];
await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 0 } });

const productJson = (id, name, price) => ({
  id, name, kind: 'resale', unit: 'قطعة', stock_qty: 10,
  cost_per_unit: 40, sale_price: price, category: 'عطور', min_qty: 0,
  pack_unit: '', pack_factor: 0, pack_price: 0, allow_pack_break: 0,
  code: '', barcode: '', manufacturer: '', description: ''
});

console.log('== ١. حفظ من غير أي تغيير');
let r = await call('POST', '/api/state', { cookie, body: { intent: 'products', settings: {}, products: [productJson(null, 'عود', 100)] } });
check('إضافة صنف -> 200', r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 80)}`);
const pid = Number(db.db.prepare("SELECT id FROM products WHERE name='عود'").get().id);
check('product.create اتسجل', db.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='product.create'").get().n === 1);

const updatesBefore = Number(db.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='product.update'").get().n);
r = await call('POST', '/api/state', { cookie, body: { intent: 'products', settings: {}, products: [productJson(pid, 'عود', 100)] } });
const updatesAfterNoop = Number(db.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='product.update'").get().n);
check('حفظ من غير تغيير ما بيكتبش صف تعديل', r.status === 200 && updatesAfterNoop === updatesBefore,
  `${r.status} | ${updatesBefore} -> ${updatesAfterNoop}`);
const lying = db.db.prepare("SELECT details FROM audit_log WHERE action='product.update'").all();
check('مفيش صف بيقول إن السعر بقى null', !lying.some(row => String(row.details).includes('"to":null')),
  JSON.stringify(lying).slice(0, 200));

console.log('\n== ٢. تغيير سعر واحد');
r = await call('POST', '/api/state', { cookie, body: { intent: 'products', settings: {}, products: [productJson(pid, 'عود', 120)] } });
const row = db.db.prepare("SELECT details FROM audit_log WHERE action='product.update'").all().pop();
const details = row ? JSON.parse(row.details) : null;
check('صف تعديل واحد بس', Number(db.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='product.update'").get().n) === updatesBefore + 1);
check('الصف بيسمّي سعر البيع بس', details && Object.keys(details.changes || {}).join(',') === 'سعر البيع',
  JSON.stringify(details?.changes));
check('الصف فيه من ١٠٠ لـ١٢٠', details?.changes?.['سعر البيع']?.from === 100 && details?.changes?.['سعر البيع']?.to === 120,
  JSON.stringify(details?.changes?.['سعر البيع']));
check('السعر في القاعدة 120 فعلاً', Number(db.db.prepare('SELECT sale_price FROM products WHERE id=?').get(pid).sale_price) === 120);

console.log('\n== ٣. محل فيه ٢٥٠ صنف');
const bulk = [];
for (let i = 0; i < 250; i += 1) bulk.push(productJson(null, 'صنف ' + i, 50));
r = await call('POST', '/api/state', { cookie, body: { intent: 'products', settings: {}, products: bulk } });
check('حفظ ٢٥٠ صنف -> 200', r.status === 200, `${r.status}`);
const created251 = Number(db.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='product.create'").get().n);
const productsNow = Number(db.db.prepare('SELECT COUNT(*) n FROM products').get().n);
check('كل الأصناف الجديدة اتسجلت (مش ٢٠٠ بس)', created251 === 251 && productsNow === 251,
  `creates=${created251} products=${productsNow}`);

console.log('\n== ٤. فاتورة شبح بعد الاسترجاع');
const first = await call('POST', '/api/sales', {
  cookie,
  body: { items: [{ type: 'item', product_id: pid, qty: 1, price: 120, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash', idempotency_key: 'k-phantom' }
});
check('فاتورة بمفتاح k-phantom', (first.status === 200 || first.status === 201) && !!first.json?.sale?.id,
  `${first.status} ${JSON.stringify(first.json).slice(0, 100)}`);
const salesBefore = Number(db.db.prepare('SELECT COUNT(*) n FROM sales').get().n);

const exp = await call('GET', '/api/backup/export', { cookie });
const restored = await call('POST', '/api/backup/restore', { cookie, body: { confirm: 'استرجاع', data: exp.json } });
check('استرجاع كامل', restored.status === 200, `${restored.status}`);
check('مفاتيح منع التكرار اتمسحت مع الاسترجاع',
  Number(db.db.prepare('SELECT COUNT(*) n FROM sale_requests').get().n) === 0,
  db.db.prepare('SELECT COUNT(*) n FROM sale_requests').get().n);

const again = await call('POST', '/api/sales', {
  cookie,
  body: { items: [{ type: 'item', product_id: pid, qty: 1, price: 120, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash', idempotency_key: 'k-phantom' }
});
const dupFlag = again.json?.duplicate === true;
check('نفس المفتاح بعد الاسترجاع = فاتورة جديدة مش تكرار',
  !dupFlag && (again.status === 200 || again.status === 201),
  `${again.status} duplicate=${dupFlag} ${JSON.stringify(again.json).slice(0, 110)}`);
const newRow = db.db.prepare('SELECT invoice_no, total, id FROM sales ORDER BY created_at DESC, rowid DESC LIMIT 1').get();
check('الفاتورة الجديدة ليها رقم فاتورة في القاعدة',
  newRow && newRow.invoice_no != null && Number.isFinite(Number(newRow.invoice_no)) && String(newRow.id) === String(again.json?.sale?.id),
  `invoice_no=${newRow?.invoice_no} id=${newRow?.id}`);
check('الفاتورة موجودة في القاعدة فعلاً',
  Number(db.db.prepare('SELECT COUNT(*) n FROM sales').get().n) === salesBefore + 1,
  `${salesBefore} -> ${db.db.prepare('SELECT COUNT(*) n FROM sales').get().n}`);

console.log('\n== ٥. استرجاع بيفشل في نص الدفعة');
const snapshotOfState = () => ({
  sales: Number(db.db.prepare('SELECT COUNT(*) n FROM sales').get().n),
  products: Number(db.db.prepare('SELECT COUNT(*) n FROM products').get().n),
  customers: Number(db.db.prepare('SELECT COUNT(*) n FROM customers').get().n),
  movements: Number(db.db.prepare('SELECT COUNT(*) n FROM stock_movements').get().n)
});
const beforeMid = snapshotOfState();
const realBatch = env.DB.batch.bind(env.DB);
let batches = 0;
env.DB.batch = async statements => {
  batches += 1;
  if (batches === 1) return realBatch(statements);
  const injected = [...statements];
  injected.splice(Math.floor(injected.length / 2), 0, env.DB.prepare("INSERT INTO sales (id) VALUES ('__boom__')"));
  return realBatch(injected);
};
const mid = await call('POST', '/api/backup/restore', { cookie, body: { confirm: 'استرجاع', data: exp.json } });
env.DB.batch = realBatch;
check('الاسترجاع الفاشل بيرجع خطأ', mid.status >= 400, `${mid.status} ${JSON.stringify(mid.json).slice(0, 90)}`);
check('القاعدة ما اتغيّرتش نص تغيير', JSON.stringify(snapshotOfState()) === JSON.stringify(beforeMid),
  `${JSON.stringify(beforeMid)} -> ${JSON.stringify(snapshotOfState())}`);
const afterSale = await call('POST', '/api/sales', {
  cookie,
  body: { items: [{ type: 'item', product_id: pid, qty: 1, price: 120, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash', idempotency_key: 'k-after-mid' }
});
check('البيع شغال بعد الفشل', afterSale.status === 200 || afterSale.status === 201, afterSale.status);

console.log('\n== ٦. نسخة أكبر من السقف: رفض من غير ما ياخد مكان نسخة');
const imgStmt = db.db.prepare('INSERT INTO product_images (product_id, mime, bytes, rev, updated_at) VALUES (?,?,?,?,?)');
for (let i = 0; i < 501; i += 1) {
  imgStmt.run('img-' + i, 'image/png', new Uint8Array([1, 2, 3]), 'r' + i, now);
}
const bigExport = await call('GET', '/api/backup/export', { cookie });
const snapsBefore = Number(db.db.prepare('SELECT COUNT(*) n FROM backup_snapshots').get().n);
const big = await call('POST', '/api/backup/restore', { cookie, body: { confirm: 'استرجاع', data: bigExport.json } });
const snapsAfter = Number(db.db.prepare('SELECT COUNT(*) n FROM backup_snapshots').get().n);
check('النسخة الكبيرة اترفضت قبل أي كتابة', big.status === 413 && big.json?.error === 'restore_too_large',
  `${big.status} ${JSON.stringify(big.json).slice(0, 120)}`);
check('الرفض ماستهلكش نسخة أمان', snapsAfter === snapsBefore, `${snapsBefore} -> ${snapsAfter}`);
check('الرفض ساب بيانات المحل زي ما هي',
  Number(db.db.prepare('SELECT COUNT(*) n FROM products').get().n) === productsNow,
  db.db.prepare('SELECT COUNT(*) n FROM products').get().n);

console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} t35 (${failures} فشل)`);
process.exit(failures === 0 ? 0 : 1);
