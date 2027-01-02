// Harness: drawer truth vs server expectation, cancellation, return-on-cancelled, invoice discount permission.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';

import path from 'node:path';
import { buildDatabase } from './migrate.mjs';
const WORKER = process.env.W
  ? path.resolve(process.cwd(), process.env.W)
  : new URL('../server/worker.js', import.meta.url).pathname;
const dbPath = process.env.DB || '/tmp/misk-t9.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
buildDatabase(db.db);
const env = makeEnv(db);
const worker = (await import(WORKER + '?v=' + Date.now())).default;
async function call(method, path, { body, cookie } = {}) {
  const h = {}; if (cookie) h.Cookie = cookie;
  let payload; if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await worker.fetch(new Request('https://misk.test' + path, { method, headers: h, body: payload }), env);
  const t = await res.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: res.status, json: j, headers: res.headers };
}
const now = new Date().toISOString();
const hash = hashPassword('testpass1');
const uid = db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hash, uid);
const roles = Object.fromEntries(db.db.prepare(`SELECT id, name FROM roles`).all().map(r => [r.name, r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`).run(uid, roles.manager);
db.db.prepare(`INSERT INTO expense_categories (name) VALUES ('نثري')`).run();
// cashier with only sales+returns+customers (no line_discount)
const cashierHash = hashPassword('cashpass1');
const cr = db.db.prepare(`INSERT INTO users (username, password_hash, role, active, created_at, must_change_password) VALUES ('cashier1', ?, 'cashier', 1, ?, 0)`).run(cashierHash, now);
const cashierId = Number(cr.lastInsertRowid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`).run(cashierId, roles.cashier);

const login = await call('POST', '/api/login', { body: { username: 'admin', password: 'testpass1' } });
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
const loginC = await call('POST', '/api/login', { body: { username: 'cashier1', password: 'cashpass1' } });
const cookieC = (loginC.headers.get('set-cookie') || '').split(';')[0];
console.log('manager login', login.status, 'cashier login', loginC.status, JSON.stringify(loginC.json.user || {}));

const mk = (name, price, cost, stock) => Number(db.db.prepare(`INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, avg_cost, sale_price, category, min_qty, pack_unit, pack_factor, pack_price, allow_pack_break, created_at, updated_at, active) VALUES (?, 'resale','قطعة', ?, ?, ?, ?, 'عطور', 0, '', 0, 0, 0, ?, ?, 1)`).run(name, stock, cost, cost, price, now, now).lastInsertRowid);
const p1 = mk('عود', 100, 40, 1000);
const cust = Number(db.db.prepare(`INSERT INTO customers (name, phone, balance, created_at, updated_at) VALUES ('عميل آجل','0111',0,?,?)`).run(now, now).lastInsertRowid);

const open = await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 500 } });
const shiftId = open.json?.shift?.id;
console.log('shift open', open.status, 'id', shiftId);

let physical = 500;
/* أي سطر بيطلع MISMATCH بيفشّل السكربت. قبل كده كان بيطبع MISMATCH
   ويخرج بصفر، فالسويت كانت بتبان خضرا والدرج مش مظبوط. */
let walkFailures = 0;
async function expected(label) {
  const cur = await call('GET', '/api/shifts/current', { cookie });
  const e = cur.json?.expected_cash;
  const same = Number(e) === Number(physical);
  if (!same) walkFailures += 1;
  console.log(`  ${label.padEnd(46)} server=${String(e).padStart(9)}  drawer=${String(physical).padStart(9)}  ${same ? 'OK' : 'MISMATCH ' + (Number(e) - Number(physical)).toFixed(2)}`);
  return Number(e);
}
const sell = (body, ck = cookie) => call('POST', '/api/sales', { cookie: ck, body });

console.log('\n--- 1) drawer walk');
await expected('after open (float only)');
const s1 = await sell({ items: [{ type: 'item', product_id: p1, qty: 2, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash', paid: 200 });
physical += 200; await expected('cash sale 200');
const s2 = await sell({ items: [{ type: 'item', product_id: p1, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'card' });
await expected('card sale 100 (no drawer)');
const detail = await call('GET', `/api/sales/${s1.json.sale.id}`, { cookie });
const line1 = detail.json.items[0];
const ret = await call('POST', '/api/returns', { cookie, body: { sale_id: s1.json.sale.id, reason: 'مرتجع تجربة', items: [{ sale_item_id: line1.id, qty: 1 }] } });
console.log('  return status', ret.status, 'refund', JSON.stringify(ret.json?.return?.refund));
physical -= 100; await expected('after cash return 100');
const exp = await call('POST', '/api/expenses', { cookie, body: { category: 'نثري', amount: 10, payment_method: 'cash' } });
console.log('  petty expense', exp.status);
physical -= 10; await expected('after petty expense 10');
// credit sale paid 0, then transfer collection
const s3 = await sell({ items: [{ type: 'item', product_id: p1, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash', paid: 0, customer_id: cust });
console.log('  credit sale', s3.status, JSON.stringify(s3.json?.sale || s3.json).slice(0, 120));
const pay = await call('POST', `/api/sales/${s3.json.sale.id}/pay`, { cookie, body: { amount: 50, method: 'transfer' } });
console.log('  transfer collection 50', pay.status);
await expected('after transfer collection 50 (no drawer)');
// cancellation
const s4 = await sell({ items: [{ type: 'item', product_id: p1, qty: 1, price: 70, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash', paid: 70 });
physical += 70; await expected('cash sale 70');
const beforeCancel = db.db.prepare(`SELECT stock_qty FROM products WHERE id=?`).get(p1).stock_qty;
const cancel = await call('POST', `/api/sales/${s4.json.sale.id}/cancel`, { cookie, body: { reason: 'إلغاء تجربة' } });
physical -= 70;
const afterCancel = db.db.prepare(`SELECT stock_qty FROM products WHERE id=?`).get(p1).stock_qty;
const mv = db.db.prepare(`SELECT kind, amount FROM drawer_movements WHERE reference=?`).all('sale_cancel:' + s4.json.sale.id);
console.log('  cancel status', cancel.status, '| stock', beforeCancel, '->', afterCancel, '(+1 expected) | drawer movement', JSON.stringify(mv));
await expected('after cancelling the 70 cash sale');

console.log('\n--- 2) return against a cancelled invoice');
const r2 = await call('POST', '/api/returns', { cookie, body: { sale_id: s4.json.sale.id, reason: 'مرتجع على ملغية', items: [{ sale_item_id: (await call('GET', `/api/sales/${s4.json.sale.id}`, { cookie })).json.items[0].id, qty: 1 }] } });
console.log('  return on cancelled sale ->', r2.status, JSON.stringify(r2.json).slice(0, 160));
const stockAfter = db.db.prepare(`SELECT stock_qty FROM products WHERE id=?`).get(p1).stock_qty;
console.log('  stock now', stockAfter, '(should stay', afterCancel + ')');

console.log('\n--- 3) cashier invoice discount (no line_discount grant)');
const cd = await sell({ items: [{ type: 'item', product_id: p1, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], discount: 90, payment_method: 'cash', paid: 10 }, cookieC);
console.log('  cashier POST /api/sales with discount 90 ->', cd.status, JSON.stringify(cd.json).slice(0, 160));
const cd2 = await sell({ items: [{ type: 'item', product_id: p1, qty: 1, price: 100, discount: { mode: 'amount', value: 10 } }], payment_method: 'cash', paid: 90 }, cookieC);
console.log('  cashier line discount 10 ->', cd2.status, JSON.stringify(cd2.json).slice(0, 120));

console.log('\n--- 4) close shift with the number the cashier saw');
const seen = await call('GET', '/api/shifts/current', { cookie });
const counted = Number(seen.json.expected_cash);
const close = await call('POST', `/api/shifts/${shiftId}/close`, { cookie, body: { counted_cash: counted, close_note: 'إقفال تجربة' } });
console.log('  cashier saw expected', counted, '-> close status', close.status);
console.log('  stored expected_cash', close.json?.shift?.expected_cash, 'difference', close.json?.shift?.difference);
console.log('  summary expected_calc', close.json?.summary?.expected_cash_calc, 'summary cash.expected', close.json?.summary?.cash?.expected);
console.log('  summary sales.count', close.json?.summary?.sales?.count, 'sales.total', close.json?.summary?.sales?.total, 'profit', close.json?.summary?.profit);
const realSales = db.db.prepare(`SELECT COUNT(*) c, SUM(total) t FROM sales WHERE cancelled_at IS NULL`).get();
console.log('  DB non-cancelled sales', JSON.stringify(realSales));

/* ===== تأكيدات: السكربت بيفشل لو أي رقم مش مطابق ===== */
let failures = walkFailures;
function check(label, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : ' — ' + detail}`);
  if (!ok) failures += 1;
}
console.log('\n--- تأكيدات');
check('كل سطور الدرج مطابقة (walk)', walkFailures === 0, `mismatches=${walkFailures}`);
check('الإقفال نجح', close.status === 200, close.status);
check('الفرق صفر عند الإقفال بالرقم اللي الكاشير شافه',
  Number(close.json?.shift?.difference) === 0, `difference=${close.json?.shift?.difference}`);
check('expected المخزّن = الرقم اللي الكاشير شافه',
  Number(close.json?.shift?.expected_cash) === counted, `${close.json?.shift?.expected_cash} vs ${counted}`);
check('الملخص: عدد الفواتير = القاعدة',
  Number(close.json?.summary?.sales?.count) === Number(realSales.c),
  `summary=${close.json?.summary?.sales?.count} db=${realSales.c}`);
check('الملخص: إجمالي المبيعات = القاعدة',
  Number(close.json?.summary?.sales?.total) === Number(realSales.t || 0),
  `summary=${close.json?.summary?.sales?.total} db=${realSales.t}`);
check('الملخص: expected_cash_calc = cash.expected',
  Number(close.json?.summary?.expected_cash_calc) === Number(close.json?.summary?.cash?.expected),
  `${close.json?.summary?.expected_cash_calc} vs ${close.json?.summary?.cash?.expected}`);
console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} t9 (${failures} فشل)`);
process.exit(failures === 0 ? 0 : 1);
