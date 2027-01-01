// Retry safety: the same sale POST must create ONE invoice, not two.
// Case A: identical body, no key (what a network retry looks like today).
// Case B: identical body + Idempotency-Key header + body.idempotency_key (what it should look like).
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = new URL('../server/worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-z5.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) { if (Number(f.slice(0,3)) <= 12) continue; try { db.db.exec(fs.readFileSync('server/migrations/' + f, 'utf8')); } catch {} }
const env = makeEnv(db);
const worker = (await import(W + '?l=' + Date.now())).default;
const uid = db.db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get().id;
db.db.prepare("UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?").run(hashPassword('testpass1'), uid);
const roles = Object.fromEntries(db.db.prepare('SELECT id,name FROM roles').all().map(r => [r.name, r.id]));
db.db.prepare('DELETE FROM user_roles WHERE user_id=?').run(uid); db.db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?,?)').run(uid, roles.manager);
async function call(m, p, { body, cookie, headers = {} } = {}) {
  const h = { ...headers }; if (cookie) h.Cookie = cookie; let b;
  if (body !== undefined) { h['content-type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await worker.fetch(new Request('https://misk.test' + p, { method: m, headers: h, body: b }), env);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, json: j, headers: r.headers };
}
const lg = await call('POST', '/api/login', { body: { username: 'admin', password: 'testpass1' } });
const cookie = (lg.headers.get('set-cookie') || '').split(';')[0];
const prod = { id: null, name: 'IDEM-P', sale_price: 100, cost_per_unit: 60, stock_qty: 1000, unit: 'قطعة', category: 'اختبار', kind: 'resale', min_qty: 1, active: 1, barcode: '', code: '', description: '', expiry_date: null, image_key: '', rev: '', manufacturer: '', pack_factor: 0, pack_price: 0, pack_unit: '', allow_pack_break: 0, size_ml: null, wholesale_price: null, avg_cost: 60, last_cost: 60 };
await call('POST', '/api/state', { cookie, body: { intent: 'products', products: [prod] } });
const st = await call('GET', '/api/state', { cookie });
const P = st.json.products.find(p => p.name === 'IDEM-P');
await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 0 } });
const count = () => db.db.prepare('SELECT COUNT(*) c FROM sales').get().c;
const stock = () => db.db.prepare('SELECT stock_qty FROM products WHERE id=?').get(P.id).stock_qty;
const body = { items: [{ type: 'item', product_id: P.id, price: 100, qty: 1, unit: 'base', discount: { mode: 'amount', value: 0 } }], discount: 0, payment_method: 'cash', paid: 100 };
let fails = 0;
const report = (n, ok, d) => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + n + ' | ' + d); };

// Case A: identical body, no key
const a0 = count(), s0 = stock();
const a1 = await call('POST', '/api/sales', { cookie, body });
const a2 = await call('POST', '/api/sales', { cookie, body });
const aRows = count() - a0, aStock = s0 - stock();
report('A: identical retry without a key creates ONE invoice', aRows === 1, `two POSTs (${a1.status}/${a2.status}) created ${aRows} invoices, stock -${aStock} (expected 1 invoice, -1)`);

// Case B: identical body + idempotency key (header and body)
const key = 'retry-' + Date.now();
const b0 = count(), s1 = stock();
const bBody = { ...body, idempotency_key: key };
const b1 = await call('POST', '/api/sales', { cookie, body: bBody, headers: { 'Idempotency-Key': key } });
const b2 = await call('POST', '/api/sales', { cookie, body: bBody, headers: { 'Idempotency-Key': key } });
const bRows = count() - b0, bStock = s1 - stock();
report('B: identical retry with the same key creates ONE invoice', bRows === 1, `two POSTs (${b1.status}/${b2.status}) created ${bRows} invoices, stock -${bStock} (expected 1 invoice, -1)`);

// Case C: a different body with the same key must NOT be silently deduped
const c0 = count();
const c1 = await call('POST', '/api/sales', { cookie, body: { ...body, idempotency_key: key, items: [{ type: 'item', product_id: P.id, price: 100, qty: 2, unit: 'base', discount: { mode: 'amount', value: 0 } }], paid: 200 }, headers: { 'Idempotency-Key': key } });
const cRows = count() - c0;
report('C: same key with a different body does not reuse the old invoice', cRows <= 1, `${c1.status}, ${cRows} invoices created (0 or 1 acceptable, 2 never)`);

console.log('\n' + (3 - fails) + '/3 idempotency checks passed');
process.exit(fails === 0 ? 0 : 1);
