import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { loadWorker, q, one, loginCookie } from './lib.mjs';
import { buildDatabase } from './migrate.mjs';

const DB = '/tmp/tax-run.sqlite';
for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.unlinkSync(f); } catch {} }

const { db, call } = await loadWorker(DB);
db.db.exec(fs.readFileSync('/workspace/misk-fix/schema.sql', 'utf8'));
db.db.exec(fs.readFileSync('/workspace/misk-fix/server/migrations/039-tax.sql', 'utf8'));

const login = await call('POST', '/api/login', { body: { username: 'admin', password: 'admin' } });
const cookie = loginCookie('admin', 'admin', login);
await call('POST', `/api/users/${login.json.user.id}/password`, { cookie, body: { new_password: 'a-real-password-1' } });

const P = [];
for (const [name, price, cost] of [['A', 150, 60], ['B', 150, 60], ['C', 150, 60]]) {
  db.db.prepare(`INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, sale_price, category, min_qty, created_at, updated_at)
    VALUES (?, 'resale', 'قطعة', 500, ?, ?, '', 0, datetime('now'), datetime('now'))`).run(name, cost, price);
  P.push(one(db, `SELECT id FROM products WHERE name = '${name}'`).id);
}
db.db.prepare("INSERT INTO customers (name, phone, created_at, updated_at) VALUES ('عميل تجريبي', '01000000000', datetime('now'), datetime('now'))").run();
const custId = one(db, "SELECT id FROM customers WHERE name = 'عميل تجريبي'").id;

async function settings(s) {
  const r = await call('POST', '/api/state', { cookie, body: { settings: s, products: [] } });
  return r;
}
function show(tag, s) {
  console.log(tag, JSON.stringify({
    subtotal: s.subtotal, discount: s.discount, total: s.total,
    tax_rate: s.tax_rate, tax_amount: s.tax_amount,
    paid: s.paid, remaining: s.remaining, profit: s.profit, cost: s.cost
  }));
}

/* A — الضريبة مقفولة، النسبة 0 */
console.log('--- A: مفتاح مقفول، نسبة 0');
console.log('settings', JSON.stringify((await settings({ tax_enabled: '0', tax_rate: '0' })).status));
let r = await call('POST', '/api/sales', { cookie, body: { items: [
  { type: 'item', product_id: P[0], price: 150, qty: 1, unit: 'base' },
  { type: 'item', product_id: P[1], price: 150, qty: 1, unit: 'base' },
  { type: 'item', product_id: P[2], price: 150, qty: 1, unit: 'base' }], discount: 50 } });
console.log('status', r.status); show('sale A', r.json.sale ?? r.json);
const saleA = r.json.sale ?? r.json;

/* B — مفتاح مفتوح، 14% */
console.log('--- B: مفتوح 14%');
console.log('settings', JSON.stringify((await settings({ tax_enabled: '1', tax_rate: '14' })).status));
r = await call('POST', '/api/sales', { cookie, body: { items: [
  { type: 'item', product_id: P[0], price: 150, qty: 1, unit: 'base' },
  { type: 'item', product_id: P[1], price: 150, qty: 1, unit: 'base' },
  { type: 'item', product_id: P[2], price: 150, qty: 1, unit: 'base' }], discount: 50, customer_id: custId } });
console.log('status', r.status); show('sale B', r.json.sale ?? r.json);
const saleB = r.json.sale ?? r.json;

/* C — 100% */
console.log('--- C: مفتوح 100%');
await settings({ tax_enabled: '1', tax_rate: '100' });
r = await call('POST', '/api/sales', { cookie, body: { items: [
  { type: 'item', product_id: P[0], price: 150, qty: 1, unit: 'base' },
  { type: 'item', product_id: P[1], price: 150, qty: 1, unit: 'base' },
  { type: 'item', product_id: P[2], price: 150, qty: 1, unit: 'base' }], discount: 50 } });
console.log('status', r.status); show('sale C', r.json.sale ?? r.json);

/* D — 7.5% على 333.33 */
console.log('--- D: 7.5% على 333.33');
await settings({ tax_enabled: '1', tax_rate: '7.5' });
r = await call('POST', '/api/sales', { cookie, body: { items: [
  { type: 'item', product_id: P[0], price: 111.11, qty: 1, unit: 'base' },
  { type: 'item', product_id: P[1], price: 111.11, qty: 1, unit: 'base' },
  { type: 'item', product_id: P[2], price: 111.11, qty: 1, unit: 'base' }] } });
console.log('status', r.status); show('sale D', r.json.sale ?? r.json);

db.db.prepare("INSERT INTO shifts (opened_by_user_id, opening_float, opened_at, status) VALUES (1, 0, datetime('now'), 'open')").run();

/* E — مرتجع جزئي: 2 من 3 على فاتورة B */
console.log('--- E: مرتجع جزئي 2 من 3 على B');
const itemsB = q(db, `SELECT id, qty, net_line_total FROM sale_items WHERE sale_id = '${saleB.id}' ORDER BY id`);
console.log('sale_items B', JSON.stringify(itemsB));
const ret = await call('POST', '/api/returns', { cookie, body: { sale_id: saleB.id, reason: 'تجربة', items: [
  { sale_item_id: itemsB[0].id, qty: 1 }, { sale_item_id: itemsB[1].id, qty: 1 }] } });
console.log('return status', ret.status, JSON.stringify(ret.json?.return ?? ret.json));
const retRow = one(db, `SELECT total, tax_rate, tax_amount FROM returns WHERE sale_id = '${saleB.id}'`);
console.log('returns row', JSON.stringify(retRow));

/* F — باقي الفاتورة */
console.log('--- F: مرتجع باقي الفاتورة');
const itemsB2 = q(db, `SELECT id, qty FROM sale_items WHERE sale_id = '${saleB.id}' ORDER BY id`);
const ret2 = await call('POST', '/api/returns', { cookie, body: { sale_id: saleB.id, reason: 'تجربة 2', items: [
  { sale_item_id: itemsB2[2].id, qty: 1 }] } });
console.log('return2 status', ret2.status, JSON.stringify(ret2.json?.return ?? ret2.json));
console.log('returns rows', JSON.stringify(q(db, `SELECT total, tax_rate, tax_amount FROM returns WHERE sale_id = '${saleB.id}'`)));

/* G — تحقق */
console.log('--- G: تحقق');
console.log('مفتوح + نسبة 0 =>', (await settings({ tax_enabled: '1', tax_rate: '0' })).json);
console.log('نسبة 101 =>', (await settings({ tax_enabled: '1', tax_rate: '101' })).json);
console.log('نسبة -5 =>', (await settings({ tax_enabled: '0', tax_rate: '-5' })).json);

/* H — التقارير ما اتلمستش */
await settings({ tax_enabled: '1', tax_rate: '14' });
const rep = await call('GET', '/api/reports', { cookie });
const sums = one(db, 'SELECT ROUND(SUM(total),2) AS t, ROUND(SUM(profit),2) AS p, ROUND(SUM(tax_amount),2) AS tax FROM sales');
console.log('--- H: مجموع sales.total (صافي) و profit و tax_amount:', JSON.stringify(sums));
console.log('reports.totals', JSON.stringify(rep.json?.totals ?? rep.json?.summary ?? null).slice(0, 400));
console.log('DONE');
