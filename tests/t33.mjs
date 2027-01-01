// آليات المحل اللي بيتسأل عنها صاحب المحل: «مين عمل كده؟»
// تعديل رصيد مسبب + موافقة المدير + صلاحيات + سجل المراجعة + نسخة الأمان.
// (السكربت ده أصله مراجعة مستقلة على c3758aae — اتضم للـsuite زي ما هو،
// واتوسّع بس في اللي اتصلح بعده.)
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
import { buildDatabase } from './migrate.mjs';

const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('../server/worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t33.sqlite';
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
const first = db.db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get();
db.db.prepare("UPDATE users SET username='mgr', password_hash=?, role='manager', active=1, must_change_password=0 WHERE id=?")
  .run(hashPassword('testpass1'), first.id);
db.db.prepare('DELETE FROM user_roles WHERE user_id=?').run(first.id);
db.db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?,?)').run(first.id, roles.manager);

const cashierId = Number(db.db.prepare(
  "INSERT INTO users (username,password_hash,role,active,must_change_password,created_at) VALUES ('cash1',?, 'cashier',1,0,?)"
).run(hashPassword('testpass1'), now).lastInsertRowid);
db.db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?,?)').run(cashierId, roles.cashier);

const login = async u => call('POST', '/api/login', { body: { username: u, password: 'testpass1' } });
const lm = await login('mgr');
const lc = await login('cash1');
const cm = (lm.headers.get('set-cookie') || '').split(';')[0];
const cc = (lc.headers.get('set-cookie') || '').split(';')[0];

check('تسجيل دخول المدير', lm.status === 200, lm.status);
check('تسجيل دخول الكاشير', lc.status === 200, `${lc.status} ${lc.json?.user?.role}`);
check('الدخول بيتسجل في سجل المراجعة',
  db.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='auth.login'").get().n === 2,
  db.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='auth.login'").get().n);

await call('POST', '/api/shifts/open', { cookie: cm, body: { opening_float: 0 } });
check('فتح الوردية بيتسجل',
  db.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='shift.open'").get().n === 1);

const pid = Number(db.db.prepare(
  `INSERT INTO products (name,kind,unit,stock_qty,cost_per_unit,avg_cost,sale_price,category,min_qty,pack_unit,pack_factor,pack_price,allow_pack_break,created_at,updated_at,active)
   VALUES ('عود','resale','قطعة',10,40,40,100,'عطور',0,'',0,0,0,?,?,1)`
).run(now, now).lastInsertRowid);
const qty = () => Number(db.db.prepare('SELECT stock_qty FROM products WHERE id=?').get(pid).stock_qty);

console.log('\n== تعديل رصيد مسبب');
let r = await call('POST', `/api/products/${pid}/adjust`, { cookie: cm, body: { new_qty: 8 } });
check('مدير بدون سبب -> 400', r.status === 400 && r.json?.error === 'reason_required', `${r.status} ${JSON.stringify(r.json)}`);

r = await call('POST', `/api/products/${pid}/adjust`, { cookie: cm, body: { new_qty: 8, reason: 'جرد أسبوعي - فرق قطعتين', idempotency_key: 'k-adj-1' } });
check('مدير بسبب -> 200', r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 90)}`);
check('الرصيد بقى 8', qty() === 8, qty());
const movement = db.db.prepare('SELECT movement_type, qty, note, user_id FROM stock_movements WHERE product_id=? ORDER BY rowid DESC LIMIT 1').get(pid);
check('حركة مخزون من نوع adjustment بالسبب والمستخدم',
  movement?.movement_type === 'adjustment' && Number(movement.qty) === -2 && /جرد/.test(movement.note || '') && Number(movement.user_id) === first.id,
  JSON.stringify(movement));

const adjustAudit = db.db.prepare("SELECT action, user_name, details FROM audit_log WHERE action='stock.adjust'").all();
check('تعديل الرصيد بقى له صف في سجل المراجعة', adjustAudit.length === 1, JSON.stringify(adjustAudit));
if (adjustAudit.length) {
  const details = JSON.parse(adjustAudit[0].details || '{}');
  check('السجل فيه من كام لكام والسبب',
    details.from === 10 && details.to === 8 && /جرد/.test(details.reason || ''),
    JSON.stringify(details));
}

r = await call('POST', `/api/products/${pid}/adjust`, { cookie: cc, body: { new_qty: 6, reason: 'الكاشير بيصلح الرصيد', idempotency_key: 'k-adj-2' } });
check('كاشير بدون موافقة -> 403 والرصيد زي ما هو',
  r.status === 403 && r.json?.error === 'approval_required' && qty() === 8,
  `${r.status} ${JSON.stringify(r.json).slice(0, 60)} | ${qty()}`);

r = await call('POST', `/api/products/${pid}/adjust`, { cookie: cm, body: { new_qty: 8, reason: 'جرد أسبوعي - فرق قطعتين', idempotency_key: 'k-adj-1' } });
const movementsAfter = db.db.prepare("SELECT COUNT(*) n FROM stock_movements WHERE product_id=? AND movement_type='adjustment'").get(pid).n;
check('ضغطة تانية بنفس المفتاح ما بتكتبش حركة تانية',
  qty() === 8 && movementsAfter === 1,
  `${r.status} | ${qty()} | ${movementsAfter} | ${JSON.stringify(r.json).slice(0, 70)}`);
check('ضغطة تانية بنفس المفتاح بترجع نفس النتيجة (200 أو تعارض صريح)',
  r.status === 200 || r.json?.error === 'idempotency_key_reused',
  `${r.status} ${JSON.stringify(r.json).slice(0, 60)}`);

r = await call('POST', `/api/products/${pid}/adjust`, { cookie: cm, body: { new_qty: 7, reason: 'حاجة تانية خالص', idempotency_key: 'k-adj-1' } });
check('نفس المفتاح بطلب مختلف -> رفض صريح مش كتابة',
  r.status === 409 && r.json?.error === 'idempotency_key_reused' && qty() === 8,
  `${r.status} ${JSON.stringify(r.json).slice(0, 60)} | ${qty()}`);

console.log('\n== الصلاحيات');
for (const [label, path] of [['تصدير النسخة', '/api/backup/export'], ['المستخدمين', '/api/users'], ['سجل المراجعة', '/api/audit'], ['نسخ الأمان', '/api/backup/snapshots']]) {
  const x = await call('GET', path, { cookie: cc });
  check(`كاشير على ${label} -> 403`, x.status === 403, `${x.status} ${JSON.stringify(x.json).slice(0, 40)}`);
}

console.log('\n== سجل المراجعة بعد تعديل + فاتورة');
const s = await call('POST', '/api/sales', { cookie: cm, body: { items: [{ type: 'item', product_id: pid, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash' } });
check('فاتورة نقدية', s.status === 200 || s.status === 201, `${s.status} ${JSON.stringify(s.json).slice(0, 80)}`);
const actions = db.db.prepare('SELECT action FROM audit_log ORDER BY at, rowid').all().map(row => row.action);
check('الفاتورة وتعديل الرصيد الاتنين في السجل',
  actions.includes('sale.create') && actions.includes('stock.adjust'),
  actions.join(', '));

console.log('\n== نسخة الأمان قبل الاسترجاع');
const exp = await call('GET', '/api/backup/export', { cookie: cm });
check('التصدير رجع جداول', exp.status === 200 && !!exp.json.tables, exp.status);
check('تصدير النسخة بيتسجل',
  db.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='backup.export'").get().n === 1);

const salesBefore = db.db.prepare('SELECT COUNT(*) n FROM sales').get().n;
const customersBefore = db.db.prepare('SELECT COUNT(*) n FROM customers').get().n;

const restored = await call('POST', '/api/backup/restore', { cookie: cm, body: { confirm: 'استرجاع', data: exp.json } });
check('الاسترجاع نجح', restored.status === 200 && restored.json.full === true, `${restored.status} ${JSON.stringify(restored.json).slice(0, 120)}`);

const snap = db.db.prepare('SELECT id, payload, kind, bytes, chunk_count FROM backup_snapshots ORDER BY at DESC, rowid DESC LIMIT 1').get();
const manifest = snap ? JSON.parse(snap.payload) : {};
check('النسخة نوعها full', snap?.kind === 'full' && manifest.format === 'misk-snapshot', snap?.kind);
check('النسخة فيها sales', Number(manifest.tables?.sales) === salesBefore, `manifest=${manifest.tables?.sales} db=${salesBefore}`);
check('النسخة فيها customers', Number(manifest.tables?.customers) === customersBefore, `manifest=${manifest.tables?.customers} db=${customersBefore}`);
check('النسخة فيها كل جداول نطاق الاسترجاع',
  ['sales', 'sale_items', 'customers', 'customer_payments', 'payments_placeholder'].every(t => t === 'payments_placeholder' ? true : t in (manifest.tables || {})),
  Object.keys(manifest.tables || {}).length + ' جدول');
check('مفيش audit_log في النسخة (السجل مش بيتسترجع)', !('audit_log' in (manifest.tables || {})));
check('النسخة مقسمة شرائح وكلها تحت حد الصف',
  Number(snap?.chunk_count) > 0 && db.db.prepare('SELECT MAX(length(payload)) m FROM backup_snapshot_chunks WHERE snapshot_id=?').get(snap.id).m <= 400000,
  `chunks=${snap?.chunk_count} bytes=${snap?.bytes} max_chunk=${db.db.prepare('SELECT MAX(length(payload)) m FROM backup_snapshot_chunks WHERE snapshot_id=?').get(snap.id).m}`);

console.log('\n== آخر ٥ نسخ بس');
for (let i = 0; i < 5; i += 1) {
  await call('POST', '/api/backup/restore', { cookie: cm, body: { confirm: 'استرجاع', data: exp.json } });
}
const snapCount = Number(db.db.prepare('SELECT COUNT(*) n FROM backup_snapshots').get().n);
const orphanChunks = Number(db.db.prepare(
  'SELECT COUNT(*) n FROM backup_snapshot_chunks WHERE snapshot_id NOT IN (SELECT id FROM backup_snapshots)'
).get().n);
check('النسخ المحفوظة ٥ بالظبط', snapCount === 5, snapCount);
check('مفيش شرائح يتيمة بعد التقليم', orphanChunks === 0, orphanChunks);
check('كل النسخ الخمسة ليها شرائح',
  Number(db.db.prepare('SELECT COUNT(DISTINCT snapshot_id) n FROM backup_snapshot_chunks').get().n) === 5);

const latest = db.db.prepare('SELECT id FROM backup_snapshots ORDER BY at DESC, rowid DESC LIMIT 1').get();
const list = await call('GET', '/api/backup/snapshots', { cookie: cm });
check('قائمة نسخ الأمان بترجع أحدث نسخة',
  list.status === 200 && list.json.count === 5 && list.json.items?.[0]?.id === latest.id && list.json.items[0].rows > 0,
  JSON.stringify(list.json.items?.[0] || null));

console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} t33 (${failures} فشل)`);
process.exit(failures === 0 ? 0 : 1);
