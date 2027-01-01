import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';

const dbPath = '/tmp/misk-t8b.sqlite';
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
const worker = (await import(W + '?y=' + Date.now())).default;
async function call(method, path, { body, cookie } = {}) {
  const h = {}; if (cookie) h.Cookie = cookie;
  let payload; if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await worker.fetch(new Request('https://misk.test' + path, { method, headers: h, body: payload }), env);
  const text = await res.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json, headers: res.headers };
}
const now = new Date().toISOString();
const hash = hashPassword('testpass1');
const existing = db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get();
const uid = existing.id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0 WHERE id=?`).run(hash, uid);
db.db.prepare(`UPDATE users SET username='admin' WHERE id=?`).run(uid);
const mgrRole = db.db.prepare(`SELECT id FROM roles WHERE name='manager'`).get();
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`).run(uid, mgrRole.id);
db.db.prepare(`INSERT OR IGNORE INTO expense_categories (name) VALUES ('كهربا')`).run();
const login = await call('POST', '/api/login', { body: { username: 'admin', password: 'testpass1' } });
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 500 } });
const mk = (name, cat, price, cost, stock) => Number(db.db.prepare(`INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, avg_cost, sale_price, category, min_qty, pack_unit, pack_factor, pack_price, allow_pack_break, created_at, updated_at, active) VALUES (?, 'resale','قطعة', ?, ?, ?, ?, ?, 0, '', 0, 0, 0, ?, ?, 1)`).run(name, stock, cost, cost, price, cat, now, now).lastInsertRowid);
const p1 = mk('عود', 'عطور', 100, 40, 500), p2 = mk('بخور', 'بخور', 60, 20, 500);
const cust = Number(db.db.prepare(`INSERT INTO customers (name, phone, balance, created_at, updated_at) VALUES ('عميل','0100',0,?,?)`).run(now, now).lastInsertRowid);
const sell = (items, opts = {}) => call('POST', '/api/sales', { cookie, body: { items, ...opts } });
const A = await sell([
  { type: 'item', product_id: p1, qty: 2, price: 100, discount: { mode: 'amount', value: 10 } },
  { type: 'item', product_id: p2, qty: 1, price: 60, discount: { mode: 'amount', value: 0 } }
], { discount: 10, payment_method: 'cash', paid: 240 });
const saleA = A.json.sale.id;
const B = await sell([{ type: 'item', product_id: p2, qty: 3, price: 60, discount: { mode: 'amount', value: 0 } }], { payment_method: 'card' });
const C = await sell([{ type: 'item', product_id: p1, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], { payment_method: 'cash' });
await call('POST', `/api/sales/${C.json.sale.id}/cancel`, { cookie, body: { reason: 'تجربة إلغاء' } });
// return 1 unit of p1 from sale A
const saleDetail = await call('GET', `/api/sales/${saleA}`, { cookie });
const line1 = saleDetail.json.items.find(i => i.name === 'عود');
const ret = await call('POST', '/api/returns', { cookie, body: { sale_id: saleA, reason: 'تجربة مرتجع', items: [{ sale_item_id: line1.id, qty: 1 }] } });
console.log('return', ret.status, JSON.stringify(ret.json).slice(0, 220));
await call('POST', '/api/expenses', { cookie, body: { category: 'كهربا', amount: 25, payment_method: 'cash' } });
// December sale, inserted straight into the DB (past month, different day)
const dec = '2026-12-20T12:00:00.000Z';
db.db.prepare(`INSERT INTO sales (id, created_at, total, subtotal, line_discount_total, cost, profit, discount, override, customer_id, paid, remaining, payment_method, invoice_type, invoice_no, tax_rate, tax_amount, shift_id, payment_status) VALUES ('dec1', ?, 500, 500, 0, 200, 300, 0, 0, NULL, 500, 0, 'cash', 'sale', 900, 0, 0, NULL, 'paid')`).run(dec);
db.db.prepare(`INSERT INTO sale_items (sale_id, product_id, type, name, qty, price, cost, line_total, discount_mode, discount_value, line_discount, net_line_total, unit_kind, factor, base_qty) VALUES ('dec1', ?, 'item', 'عود', 5, 100, 40, 500, 'amount', 0, 0, 500, 'base', 1, 5)`).run(p1);

const sum = (a, k) => a.reduce((s, r) => s + Number(r[k] || 0), 0);
for (const range of ['today', '7', '30', '90']) {
  const r = await call('GET', `/api/reports?range=${range}`, { cookie });
  const R = r.json;
  const d = sum(R.by_day, 's'), cat = sum(R.by_category, 's');
  const dc = sum(R.by_day, 'c'), catc = 0;
  console.log(`range=${range} status=${r.status} days=${R.by_day.length} from=${R.from} to=${R.to} by_day.s=${d.toFixed(2)} by_cat.s=${cat.toFixed(2)} diff=${(d - cat).toFixed(2)} | today.s=${R.today_totals.s} month.s=${R.month_totals.s}`);
}
const decRep = await call('GET', '/api/report?month=2026-12', { cookie });
const D = decRep.json;
console.log('month=2026-12 status', decRep.status, 'by_day', JSON.stringify(D.by_day.filter(d => d.s || d.e)), 'by_cat', JSON.stringify(D.by_category), 'month_totals', JSON.stringify(D.month_totals), 'by_month', JSON.stringify(D.by_month));
