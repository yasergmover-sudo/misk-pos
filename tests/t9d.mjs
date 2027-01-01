import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href
  : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t9d.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) {
  if (Number(f.slice(0, 3)) <= 12) continue;
  try { db.db.exec(fs.readFileSync('server/migrations/' + f, 'utf8')); } catch {}
}
const env = makeEnv(db);
const worker = (await import(W + '?d=' + Date.now())).default;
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
const open = await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 500 } });
const shiftId = open.json.shift.id;
const sell = (body) => call('POST', '/api/sales', { cookie, body });
await sell({ items: [{ type: 'item', product_id: p1, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash', paid: 100 });
const B = await sell({ items: [{ type: 'item', product_id: p1, qty: 1, price: 70, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash', paid: 70 });
await call('POST', `/api/sales/${B.json.sale.id}/cancel`, { cookie, body: { reason: 'إلغاء للاختبار' } });
const C = await sell({ items: [{ type: 'item', product_id: p1, qty: 2, price: 50, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash', paid: 100 });
const cur = await call('GET', '/api/shifts/current', { cookie });
const counted = Number(cur.json.expected_cash);
console.log('expected before close (physical 500+100+100 = 700):', counted);
const close = await call('POST', `/api/shifts/${shiftId}/close`, { cookie, body: { counted_cash: counted, close_note: 'إقفال' } });
const S = close.json.summary;
console.log('close', close.status, 'stored', close.json.shift.expected_cash, 'diff', close.json.shift.difference, 'recalc', S.expected_cash_calc);
console.log('three lines:', S.cash_sales, '+', S.credit_sales, '+', S.non_cash_sales, '=', (S.cash_sales + S.credit_sales + S.non_cash_sales).toFixed(2), '| sales.total', S.sales.total, '| count', S.sales.count);
console.log('net_cash', S.net_cash, JSON.stringify(S.net_cash_components));
console.log('drawer movements', JSON.stringify(db.db.prepare('SELECT kind, amount, reference FROM drawer_movements').all()));
