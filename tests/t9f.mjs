import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href
  : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t9f.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) {
  if (Number(f.slice(0, 3)) <= 12) continue;
  try { db.db.exec(fs.readFileSync('server/migrations/' + f, 'utf8')); } catch {}
}
const env = makeEnv(db);
const worker = (await import(W + '?f=' + Date.now())).default;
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
const open = await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 1000 } });
const shiftId = open.json.shift.id;
const pid = Number(db.db.prepare(`INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, avg_cost, sale_price, category, min_qty, pack_unit, pack_factor, pack_price, allow_pack_break, created_at, updated_at, active) VALUES ('عود','resale','قطعة',1000,40,40,100,'عطور',0,'',0,0,0,?,?,1)`).run(now, now).lastInsertRowid);
const cust = Number(db.db.prepare(`INSERT INTO customers (name, phone, balance, created_at, updated_at) VALUES ('عميل','0133',0,?,?)`).run(now, now).lastInsertRowid);
const sell = (b) => call('POST', '/api/sales', { cookie, body: b });
const stock = () => db.db.prepare('SELECT stock_qty FROM products WHERE id=?').get(pid).stock_qty;

console.log('--- cash sale 100, customer pays 40, then cancel');
let st0 = stock();
const a = await sell({ items: [{ type: 'item', product_id: pid, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash', paid: 40, customer_id: cust });
console.log('  sale', a.status, 'paid', a.json.sale.paid, 'remaining', a.json.sale.remaining, 'balance', db.db.prepare('SELECT balance FROM customers WHERE id=?').get(cust).balance);
const ca = await call('POST', `/api/sales/${a.json.sale.id}/cancel`, { cookie, body: { reason: 'إلغاء جزئي' } });
console.log('  cancel', ca.status, JSON.stringify(ca.json.sale), '| stock', st0, '->', stock(), '| balance', db.db.prepare('SELECT balance FROM customers WHERE id=?').get(cust).balance);
console.log('  movements', JSON.stringify(db.db.prepare("SELECT kind, amount FROM drawer_movements WHERE reference LIKE 'sale_cancel%'").all()));

console.log('--- card sale 100 with customer, then cancel');
let st1 = stock();
const b = await sell({ items: [{ type: 'item', product_id: pid, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'card', paid: 100, customer_id: cust });
console.log('  sale status', b.status, JSON.stringify(b.json).slice(0, 100));
if (b.status === 200) {
  const cb = await call('POST', `/api/sales/${b.json.sale.id}/cancel`, { cookie, body: { reason: 'إلغاء كارت' } });
  console.log('  cancel', cb.status, '| stock', st1, '->', stock(), '| drawer movements', JSON.stringify(db.db.prepare("SELECT kind, amount FROM drawer_movements WHERE reference LIKE 'sale_cancel%'").all()), '| refunds rows', db.db.prepare('SELECT COUNT(*) c FROM refunds').get().c);
}
const cur = await call('GET', '/api/shifts/current', { cookie });
console.log('expected now (physical 1000 - 40 = 960):', cur.json.expected_cash);
