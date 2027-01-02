// نسخة الأمان لازم تسجّل الجداول اللي كانت فاضية، وإلا الرجوع ليها بيسيب
// صفوفها القديمة ويفشل بمفتاح أجنبي — في محل لسه بدأ معظم الجداول فاضية.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
import { buildDatabase } from './migrate.mjs';

const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('../server/worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t38.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
buildDatabase(db.db);
const env = makeEnv(db);
const worker = (await import(W + '?t38=' + Date.now())).default;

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

const pid = Number(db.db.prepare("INSERT INTO products (name,kind,unit,stock_qty,cost_per_unit,avg_cost,last_cost,sale_price,category,min_qty,pack_unit,pack_factor,pack_price,allow_pack_break,created_at,updated_at,active) VALUES ('عود','resale','قطعة',10,40,40,40,100,'عطور',0,'',0,0,0,?,?,1)").run(now, now).lastInsertRowid);
const sale = await call('POST', '/api/sales', { cookie, body: { items: [{ type: 'item', product_id: pid, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash' } });
check('فاتورة كاش', sale.status === 200 || sale.status === 201, `${sale.status}`);
check('المشتريات فاضية قبل النسخة', Number(db.db.prepare('SELECT COUNT(*) n FROM purchases').get().n) === 0);

console.log('== خد نسخة أمان (استرجاع لملف)');
const exp = await call('GET', '/api/backup/export', { cookie });
check('export 200', exp.status === 200 && !!exp.json?.tables, exp.status);
const restore = await call('POST', '/api/backup/restore', { cookie, body: { confirm: 'استرجاع', data: exp.json } });
check('الاسترجاع 200', restore.status === 200, `${restore.status} ${JSON.stringify(restore.json).slice(0, 80)}`);
check('المشتريات لسه فاضية بعد الاسترجاع', Number(db.db.prepare('SELECT COUNT(*) n FROM purchases').get().n) === 0);

console.log('== بعد النسخة: بنعمل مشتروات (الجدول بقى مش فاضي)');
const pur = Number(db.db.prepare("INSERT INTO purchases (number,purchase_date,subtotal,total,created_at,updated_at) VALUES ('P1','2027-01-02',50,50,?,?)").run(now, now).lastInsertRowid);
db.db.prepare('INSERT INTO purchase_items (purchase_id,product_id,qty,unit_cost,line_total) VALUES (?,?,1,50,50)').run(pur, pid);
check('مشتروات اتسجلت', Number(db.db.prepare('SELECT COUNT(*) n FROM purchases').get().n) === 1);

console.log('== رجوع لنسخة الأمان');
const list = await call('GET', '/api/backup/snapshots', { cookie });
const snaps = list.json?.items || list.json?.snapshots || [];
const snapId = Array.isArray(snaps) && snaps.length ? (snaps[0].id ?? snaps[0].snapshot_id) : null;
check('فيه نسخة أمان واحدة على الأقل', !!snapId, JSON.stringify(list.json).slice(0, 120));
const back = await call('POST', `/api/backup/snapshots/${snapId}/restore`, { cookie, body: { confirm: 'استرجاع' } });
check('الرجوع نجح (مش 500)', back.status === 200, `${back.status} ${JSON.stringify(back.json).slice(0, 140)}`);
check('المشتريات اتمسحت زي ما كانت في النسخة', Number(db.db.prepare('SELECT COUNT(*) n FROM purchases').get().n) === 0,
  db.db.prepare('SELECT COUNT(*) n FROM purchases').get().n);
check('المنتج رجع', Number(db.db.prepare('SELECT COUNT(*) n FROM products').get().n) === 1);

console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} t38 (${failures} فشل)`);
process.exit(failures === 0 ? 0 : 1);
