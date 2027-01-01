// كتابة الأصناف بقت محتاجة intent:'products'. حفظ الإعدادات (بدون الفلاج)
// بيتطنّش فيه أي قائمة أصناف، حتى لو كاملة — عشان تاب قديم ما يرجّعش الأسعار.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t28.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) {
  if (Number(f.slice(0, 3)) <= 12) continue;
  try { db.db.exec(fs.readFileSync('server/migrations/' + f, 'utf8')); } catch {}
}
const env = makeEnv(db);
const worker = (await import(W + '?i=' + Date.now())).default;
const uid = db.db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get().id;
db.db.prepare("UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?").run(hashPassword('testpass1'), uid);
const roles = Object.fromEntries(db.db.prepare('SELECT id,name FROM roles').all().map(r => [r.name, r.id]));
db.db.prepare('DELETE FROM user_roles WHERE user_id=?').run(uid);
db.db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?,?)').run(uid, roles.manager);
async function call(m, p, { body, cookie } = {}) {
  const h = {}; if (cookie) h.Cookie = cookie; let b;
  if (body !== undefined) { h['content-type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await worker.fetch(new Request('https://misk.test' + p, { method: m, headers: h, body: b }), env);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, json: j, headers: r.headers };
}
const lg = await call('POST', '/api/login', { body: { username: 'admin', password: 'testpass1' } });
const cookie = (lg.headers.get('set-cookie') || '').split(';')[0];
const now = new Date().toISOString();
const pid = Number(db.db.prepare("INSERT INTO products (name,kind,unit,stock_qty,cost_per_unit,avg_cost,last_cost,sale_price,category,min_qty,pack_unit,pack_factor,pack_price,allow_pack_break,created_at,updated_at,active) VALUES ('عود','resale','قطعة',10,40,40,40,100,'عطور',0,'',0,0,0,?,?,1)").run(now, now).lastInsertRowid);
const row = () => db.db.prepare('SELECT sale_price, cost_per_unit FROM products WHERE id=?').get(pid);
const product = { id: pid, name: 'عود', kind: 'resale', unit: 'قطعة', stock_qty: 10, cost_per_unit: 55, sale_price: 150 };

console.log('A) start            :', JSON.stringify(row()));
const b = await call('POST', '/api/state', { cookie, body: { intent: 'products', settings: {}, products: [product] } });
console.log('B) intent products  ->', b.status, JSON.stringify(row()));
const c = await call('POST', '/api/state', { cookie, body: { settings: { shop_name: 'مسك' }, products: [{ ...product, sale_price: 100, cost_per_unit: 40 }] } });
console.log('C) settings+stale   ->', c.status, JSON.stringify(row()));
const d = await call('POST', '/api/state', { cookie, body: { settings: { shop_name: 'مسك' }, products: [] } });
console.log('D) settings only    ->', d.status, JSON.stringify(row()));

const after = row();
const ok = Number(after.sale_price) === 150 && Number(after.cost_per_unit) === 55;
console.log(ok ? '\nPASS: الأصناف بتتكتب بـintent، وحفظ الإعدادات مش بيرجّع الأسعار' : '\nFAIL');
process.exit(ok ? 0 : 1);
