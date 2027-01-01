// إجمالي قائمة الفواتير: الفاتورة الملغية بتفضل في القائمة، لكن مش في الإجمالي.
// والصف بيقول إنه ملغي (cancelled_at) عشان الشاشة تقدر تفرّق.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t24.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) {
  if (Number(f.slice(0, 3)) <= 12) continue;
  try { db.db.exec(fs.readFileSync('server/migrations/' + f, 'utf8')); } catch {}
}
const env = makeEnv(db);
const worker = (await import(W + '?c=' + Date.now())).default;
const now = new Date().toISOString();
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
await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 500 } });
const pid = Number(db.db.prepare("INSERT INTO products (name,kind,unit,stock_qty,cost_per_unit,avg_cost,sale_price,category,min_qty,pack_unit,pack_factor,pack_price,allow_pack_break,created_at,updated_at,active) VALUES ('عود','resale','قطعة',100,40,40,100,'عطور',0,'',0,0,0,?,?,1)").run(now, now).lastInsertRowid);

async function sell(price) {
  const r = await call('POST', '/api/sales', { cookie, body: { items: [{ type: 'item', product_id: pid, qty: 1, price, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash' } });
  return r.json.sale.id;
}

const a = await sell(100);
const b = await sell(70);
const before = await call('GET', '/api/sales', { cookie });
console.log('before cancel: sum_total', before.json.sum_total, '| rows', before.json.sales.length, '| cancelled_at on rows', JSON.stringify(before.json.sales.map(s => s.cancelled_at)));

const c = await call('POST', `/api/sales/${b}/cancel`, { cookie, body: { reason: 'إلغاء' } });
console.log('cancel ->', c.status);

const after = await call('GET', '/api/sales', { cookie });
console.log('after cancel : sum_total', after.json.sum_total, '| rows', after.json.sales.length, '| cancelled_count', after.json.cancelled_count, '| sum_cancelled', after.json.sum_cancelled);
console.log('rows cancelled_at:', JSON.stringify(after.json.sales.map(s => ({ no: s.invoice_no, total: s.total, cancelled_at: s.cancelled_at ? 'yes' : null }))));

const ok = after.json.sum_total === 100 && after.json.sales.length === 2 && after.json.cancelled_count === 1
  && after.json.sales.some(s => s.cancelled_at) && after.json.sales.some(s => !s.cancelled_at);
console.log(ok ? '\nPASS: القائمة فيها الاتنين، والإجمالي 100 مش 170' : '\nFAIL');
process.exit(ok ? 0 : 1);
