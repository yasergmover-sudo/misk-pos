import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href
  : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t9c.sqlite';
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
const mk = (name, price, cost, stock) => Number(db.db.prepare(`INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, avg_cost, sale_price, category, min_qty, pack_unit, pack_factor, pack_price, allow_pack_break, created_at, updated_at, active) VALUES (?, 'resale','قطعة', ?, ?, ?, ?, 'عطور', 0, '', 0, 0, 0, ?, ?, 1)`).run(name, stock, cost, cost, price, now, now).lastInsertRowid);
const p1 = mk('عود', 100, 40, 1000);
const cust = Number(db.db.prepare(`INSERT INTO customers (name, phone, balance, created_at, updated_at) VALUES ('عميل','0122',0,?,?)`).run(now, now).lastInsertRowid);
await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 500 } });
const sell = (body) => call('POST', '/api/sales', { cookie, body });
const before = db.db.prepare(`SELECT COUNT(*) c FROM sales`).get().c;
const stockBefore = db.db.prepare(`SELECT stock_qty FROM products WHERE id=?`).get(p1).stock_qty;

console.log('--- card sale WITH customer, full payment');
const A = await sell({ items: [{ type: 'item', product_id: p1, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'card', paid: 100, customer_id: cust });
console.log('  response', A.status, JSON.stringify(A.json).slice(0, 120));
const afterA = db.db.prepare(`SELECT COUNT(*) c FROM sales`).get().c;
const stockAfterA = db.db.prepare(`SELECT stock_qty FROM products WHERE id=?`).get(p1).stock_qty;
const payA = db.db.prepare(`SELECT COUNT(*) c FROM customer_payments`).get().c;
console.log(`  sales rows ${before} -> ${afterA} | stock ${stockBefore} -> ${stockAfterA} | customer_payments rows ${payA}`);

console.log('--- card sale WITH customer, partial payment (paid 40 of 100)');
const B = await sell({ items: [{ type: 'item', product_id: p1, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'card', paid: 40, customer_id: cust });
console.log('  response', B.status, JSON.stringify(B.json).slice(0, 120));
const afterB = db.db.prepare(`SELECT COUNT(*) c FROM sales`).get().c;
console.log(`  sales rows now ${afterB} | customer balance ${db.db.prepare('SELECT balance FROM customers WHERE id=?').get(cust).balance}`);

console.log('--- cash sale WITH customer (control)');
const C = await sell({ items: [{ type: 'item', product_id: p1, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash', paid: 100, customer_id: cust });
console.log('  response', C.status, 'sales rows now', db.db.prepare(`SELECT COUNT(*) c FROM sales`).get().c, 'payments', db.db.prepare(`SELECT COUNT(*) c FROM customer_payments`).get().c);
console.log('--- card sale WITHOUT customer (control)');
const D = await sell({ items: [{ type: 'item', product_id: p1, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'card' });
console.log('  response', D.status, 'sales rows now', db.db.prepare(`SELECT COUNT(*) c FROM sales`).get().c);
console.log('\nstock ledger vs balance:', JSON.stringify(db.db.prepare(`SELECT p.stock_qty, (SELECT COALESCE(SUM(qty),0) FROM stock_movements m WHERE m.product_id=p.id) mv FROM products p WHERE p.id=?`).get(p1)));
