import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const dbPath = '/tmp/misk-t8c.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) {
  if (Number(f.slice(0, 3)) <= 12) continue;
  try { db.db.exec(fs.readFileSync('server/migrations/' + f, 'utf8')); } catch {}
}
const env = makeEnv(db);
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const worker = (await import(W + '?z=' + Date.now())).default;
async function call(method, path, { body, cookie } = {}) {
  const h = {}; if (cookie) h.Cookie = cookie;
  let payload; if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await worker.fetch(new Request('https://misk.test' + path, { method, headers: h, body: payload }), env);
  const text = await res.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json, headers: res.headers };
}
const now = new Date().toISOString();
const hash = hashPassword('testpass1');
const uid = db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0 WHERE id=?`).run(hash, uid);
db.db.prepare(`UPDATE users SET username='admin' WHERE id=?`).run(uid);
const mgr = db.db.prepare(`SELECT id FROM roles WHERE name='manager'`).get();
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`).run(uid, mgr.id);
const login = await call('POST', '/api/login', { body: { username: 'admin', password: 'testpass1' } });
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 500 } });
const mk = (name, cat, price, cost, stock, kind = 'resale') => Number(db.db.prepare(`INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, avg_cost, sale_price, category, min_qty, pack_unit, pack_factor, pack_price, allow_pack_break, created_at, updated_at, active) VALUES (?,?,'قطعة', ?, ?, ?, ?, ?, 0, '', 0, 0, 0, ?, ?, 1)`).run(name, kind, stock, cost, cost, price, cat, now, now).lastInsertRowid);
const p1 = mk('عود', 'عطور', 100, 40, 500);
const bottle = mk('زجاجة 50', 'زجاجات', 0, 5, 100, 'bottle');
const oil = mk('دهن عود', 'زيوت', 0, 2, 5000, 'oil');
const sell = (items, opts = {}) => call('POST', '/api/sales', { cookie, body: { items, ...opts } });
// 1) 100% line discount on the only line -> line net 0, sale total 0
const z1 = await sell([{ type: 'item', product_id: p1, qty: 1, price: 100, discount: { mode: 'percent', value: 100 } }], { payment_method: 'cash' });
console.log('zero-net sale', z1.status, JSON.stringify(z1.json).slice(0, 160));
// 2) blend line
const z2 = await sell([{ type: 'bottle', bottle_id: bottle, qty: 2, price: 150, oils: [{ product_id: oil, grams: 10 }], alcohol_g: 0, bag_qty: 0, discount: { mode: 'amount', value: 0 } }], { payment_method: 'cash' });
console.log('blend sale', z2.status, JSON.stringify(z2.json).slice(0, 200));
// 3) orphan sale (no items) straight in DB
db.db.prepare(`INSERT INTO sales (id, created_at, total, subtotal, line_discount_total, cost, profit, discount, override, customer_id, paid, remaining, payment_method, invoice_type, invoice_no, tax_rate, tax_amount, shift_id, payment_status) VALUES ('orphan', ?, 77, 77, 0, 30, 47, 0, 0, NULL, 77, 0, 'cash', 'sale', 950, 0, 0, NULL, 'paid')`).run(now);
// 4) return on the zero-net sale? no money; instead return the blend partially
const detail = await call('GET', `/api/sales/${z2.json.sale.id}`, { cookie });
const bl = detail.json.items[0];
const r = await call('POST', '/api/returns', { cookie, body: { sale_id: z2.json.sale.id, reason: 'تجربة', items: [{ sale_item_id: bl.id, qty: 1 }] } });
console.log('blend return', r.status, JSON.stringify(r.json.return ? r.json.return.total : r.json).slice(0, 120));

const R = (await call('GET', '/api/reports?range=today', { cookie })).json;
const sum = (a, k) => a.reduce((s, x) => s + Number(x[k] || 0), 0);
console.log('by_day', JSON.stringify(R.by_day.filter(d => d.s || d.c || d.u)));
console.log('by_category', JSON.stringify(R.by_category));
console.log('sum by_day.s', sum(R.by_day, 's').toFixed(2), 'by_cat.s', sum(R.by_category, 's').toFixed(2));
console.log('sum by_day.c', sum(R.by_day, 'c').toFixed(2), 'by_day profit', (sum(R.by_day,'s')-sum(R.by_day,'c')).toFixed(2), 'by_cat net', sum(R.by_category,'net').toFixed(2));
console.log('today_totals', JSON.stringify(R.today_totals), 'month', JSON.stringify(R.month_totals));
console.log('top_items', JSON.stringify(R.top_items), 'bottom', JSON.stringify(R.bottom_products));
