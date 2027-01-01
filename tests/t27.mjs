// حفظ الإعدادات ما بيرجّعش أسعار الأصناف: تعديل سعر/تكلفة صنف،
// بعدها حفظ إعدادات (products: [])، والأسعار لازم تفضل زي ما هي.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t27.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) {
  if (Number(f.slice(0, 3)) <= 12) continue;
  try { db.db.exec(fs.readFileSync('server/migrations/' + f, 'utf8')); } catch {}
}
const env = makeEnv(db);
const worker = (await import(W + '?p=' + Date.now())).default;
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
const price = () => db.db.prepare('SELECT sale_price, cost_per_unit FROM products WHERE id=?').get(pid);

console.log('before      :', JSON.stringify(price()));

// ١) تعديل السعر والتكلفة زي ما شاشة الأصناف بتعمل (بتبعت الصنف كامل)
const edit = await call('POST', '/api/state', { cookie, body: { settings: {}, products: [{ id: pid, name: 'عود', kind: 'resale', unit: 'قطعة', stock_qty: 10, cost_per_unit: 55, sale_price: 150 }] } });
console.log('edit ->', edit.status, '|', JSON.stringify(price()));

// ٢) حفظ إعدادات (products: []) زي ما شاشة الإعدادات بتبعت
const save = await call('POST', '/api/state', { cookie, body: { settings: { shop_name: 'مسك', currency: 'ج.م' }, products: [] } });
console.log('settings ->', save.status, '|', JSON.stringify(price()));

const state = await call('GET', '/api/state', { cookie });
const fromApi = (state.json.products || []).find(p => Number(p.id) === pid);
console.log('GET /api/state:', JSON.stringify({ sale_price: fromApi?.sale_price, cost_per_unit: fromApi?.cost_per_unit }));

const after = price();
const ok = Number(after.sale_price) === 150 && Number(after.cost_per_unit) === 55
  && Number(fromApi?.sale_price) === 150 && Number(fromApi?.cost_per_unit) === 55;
console.log(ok ? '\nPASS: الأسعار فضلت 150/55 بعد حفظ الإعدادات' : '\nFAIL: الأسعار رجعت');
process.exit(ok ? 0 : 1);
