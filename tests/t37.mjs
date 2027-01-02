// الرصيد الافتتاحي في كشف العميل: سطر «تخصيص مرتجع» مش دفعة.
// الكشف كان بيدخّله في الافتتاحي مع إن سطر المرتجع نفسه محسوب، فالعميل
// اللي رصيده صفر كان بيتعرض عليه إنه مدين ٦٠.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
import { buildDatabase } from './migrate.mjs';

const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('../server/worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t37.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
buildDatabase(db.db);
const env = makeEnv(db);
const worker = (await import(W + '?t37=' + Date.now())).default;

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

const roles = Object.fromEntries(db.db.prepare('SELECT id,name FROM roles').all().map(r => [r.name, r.id]));
const uid = db.db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get().id;
db.db.prepare("UPDATE users SET username='admin', password_hash=?, role='manager', active=1, must_change_password=0 WHERE id=?")
  .run(hashPassword('testpass1'), uid);
db.db.prepare('DELETE FROM user_roles WHERE user_id=?').run(uid);
db.db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?,?)').run(uid, roles.manager);
const lg = await call('POST', '/api/login', { body: { username: 'admin', password: 'testpass1' } });
const cookie = (lg.headers.get('set-cookie') || '').split(';')[0];

/* الحالة: فاتورة ١٠٠ مدفوعة، فاتورة ٦٠ آجلة، ومرتجع ١٠٠ على الأولى
   (٦٠ تخصيص على التانية + ٤٠ كاش للعميل). الرصيد الحقيقي = صفر. */
const t1 = '2027-01-01T10:00:00.000Z';
const t2 = '2027-01-01T11:00:00.000Z';
const t3 = '2027-01-01T12:00:00.000Z';

db.db.prepare("INSERT INTO customers (id,name,phone,balance,created_at,updated_at) VALUES (1,'عميل','0100',0,?,?)").run(t1, t3);
db.db.prepare(`INSERT INTO sales (id,created_at,total,subtotal,cost,profit,paid,remaining,payment_method,payment_status,invoice_type,invoice_no,tax_amount,customer_id)
  VALUES ('sa',?,100,100,0,100,100,0,'cash','paid','sale',1,0,1)`).run(t1);
db.db.prepare(`INSERT INTO sales (id,created_at,total,subtotal,cost,profit,paid,remaining,payment_method,payment_status,invoice_type,invoice_no,tax_amount,customer_id)
  VALUES ('sb',?,60,60,0,60,0,60,'card','partial','sale',2,0,1)`).run(t2);
db.db.prepare("INSERT INTO customer_payments (customer_id,sale_id,amount,method,note,created_at) VALUES (1,'sa',100,'cash','دفعة مع الفاتورة',?)").run(t1);
db.db.prepare("INSERT INTO returns (id,sale_id,total,tax_amount,status,created_at) VALUES (1,'sa',100,0,'posted',?)").run(t3);
db.db.prepare("INSERT INTO customer_payments (customer_id,sale_id,amount,method,note,created_at) VALUES (1,'sb',60,'transfer','تخصيص مرتجع على فاتورة 1',?)").run(t3);
db.db.prepare("INSERT INTO refunds (customer_id,sale_id,return_id,amount,method,created_at) VALUES (1,'sa',1,40,'cash',?)").run(t3);

const tomorrow = '2027-01-02';
const dayAfter = '2027-01-03';
const st = await call('GET', `/api/customers/1?from=${tomorrow}&to=${dayAfter}`, { cookie });
console.log('   opening =', st.json?.opening, '| ledger =', JSON.stringify(st.json?.ledger || []).slice(0, 120));
check('الكشف رجع 200', st.status === 200, st.status);
check('الرصيد الافتتاحي صفر (مش -٦٠)', Number(st.json?.opening) === 0, `opening=${st.json?.opening}`);

/* كشف من غير «من تاريخ» لازم يفضل متسق: آخر رصيد جاري = صفر */
const full = await call('GET', '/api/customers/1', { cookie });
const rowsList = full.json?.ledger || [];
const last = rowsList.length ? rowsList[rowsList.length - 1].balance : null;
check('الكشف الكامل بينتهي على صفر', Number(last) === 0, `last=${last}`);

console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} t37 (${failures} فشل)`);
process.exit(failures === 0 ? 0 : 1);
