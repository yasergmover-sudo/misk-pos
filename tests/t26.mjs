// حدود اليوم بتوقيت القاهرة: فاتورة ١١:٣٠ بالليل بتوقيت القاهرة (= ٢١:٣٠ UTC)
// لازم تطلع في كشف اليوم المحلي، مش في اليوم اللي قبله.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t26.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) {
  if (Number(f.slice(0, 3)) <= 12) continue;
  try { db.db.exec(fs.readFileSync('server/migrations/' + f, 'utf8')); } catch {}
}
const env = makeEnv(db);
const worker = (await import(W + '?t=' + Date.now())).default;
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
const cust = await call('POST', '/api/customers', { cookie, body: { name: 'عميل حدود', phone: '01112223344' } });
const cid = cust.json.customer?.id ?? cust.json.id;

const sale = await call('POST', '/api/sales', { cookie, body: { customer_id: cid, items: [{ type: 'item', product_id: pid, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash', paid: 0 } });
console.log('sale response:', sale.status, JSON.stringify(sale.json).slice(0, 240));
const saleId = sale.json?.sale?.id ?? sale.json?.id;

// ١١:٣٠ ليلًا بتوقيت القاهرة يوم 2026-12-30 = 21:30 UTC
db.db.prepare('UPDATE sales SET created_at = ? WHERE id = ?').run('2026-12-30T21:30:00.000Z', saleId);

const sameDay = await call('GET', `/api/customers/${cid}?from=2026-12-30&to=2026-12-30`, { cookie });
const nextDay = await call('GET', `/api/customers/${cid}?from=2026-12-31&to=2026-12-31`, { cookie });
const prevDay = await call('GET', `/api/customers/${cid}?from=2026-12-29&to=2026-12-29`, { cookie });

const lines = r => (r.json.ledger || []).filter(l => l.kind === 'sale').length;
console.log('30/12 (اليوم المحلي الصح):', 'sale lines', lines(sameDay), '| opening', sameDay.json.opening, '| closing', sameDay.json.ledger.at(-1)?.balance);
console.log('31/12 (اليوم اللي بعده) :', 'sale lines', lines(nextDay), '| opening', nextDay.json.opening);
console.log('29/12 (اليوم اللي قبله) :', 'sale lines', lines(prevDay));

const ok = lines(sameDay) === 1 && lines(nextDay) === 0 && lines(prevDay) === 0;
console.log(ok ? '\nPASS: الفاتورة في يومها المحلي بس' : '\nFAIL');
process.exit(ok ? 0 : 1);
