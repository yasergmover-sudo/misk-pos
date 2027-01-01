import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href
  : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t9e.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) {
  if (Number(f.slice(0, 3)) <= 12) continue;
  try { db.db.exec(fs.readFileSync('server/migrations/' + f, 'utf8')); } catch {}
}
const env = makeEnv(db);
const worker = (await import(W + '?e=' + Date.now())).default;
async function call(method, path, { body, cookie } = {}) {
  const h = {}; if (cookie) h.Cookie = cookie;
  let p; if (body !== undefined) { h['content-type'] = 'application/json'; p = JSON.stringify(body); }
  const r = await worker.fetch(new Request('https://misk.test' + path, { method, headers: h, body: p }), env);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, json: j, headers: r.headers };
}
const now = new Date().toISOString();
const uid = db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hashPassword('testpass1'), uid);
const roles = Object.fromEntries(db.db.prepare(`SELECT id, name FROM roles`).all().map(r => [r.name, r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`).run(uid, roles.manager);
const login = await call('POST', '/api/login', { body: { username: 'admin', password: 'testpass1' } });
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 500 } });
const pid = Number(db.db.prepare(`INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, avg_cost, sale_price, size_ml, category, min_qty, pack_unit, pack_factor, pack_price, allow_pack_break, created_at, updated_at, active) VALUES ('عطر ٥٠ مل','resale','قطعة',100,40,40,250,50,'عطور',0,'',0,0,0,?,?,1)`).run(now, now).lastInsertRowid);
const s = await call('POST', '/api/sales', { cookie, body: { items: [{ type: 'item', product_id: pid, qty: 1, price: 250, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash' } });
console.log('sale', s.status, s.json.sale?.id);
const row = db.db.prepare('SELECT size_ml FROM sale_items WHERE sale_id=?').get(s.json.sale.id);
console.log('sale_items.size_ml =', row.size_ml, row.size_ml === 50 ? 'OK' : 'WRONG');
const detail = await call('GET', `/api/sales/${s.json.sale.id}`, { cookie });
console.log('getSale item.size_ml =', detail.json.items[0].size_ml, '| cancelled_at =', detail.json.sale.cancelled_at);
await call('POST', `/api/sales/${s.json.sale.id}/cancel`, { cookie, body: { reason: 'تجربة' } });
const detail2 = await call('GET', `/api/sales/${s.json.sale.id}`, { cookie });
console.log('after cancel: cancelled_at =', detail2.json.sale.cancelled_at, '| reason =', detail2.json.sale.cancel_reason);
