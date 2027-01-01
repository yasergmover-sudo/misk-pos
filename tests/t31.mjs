// منع تكرار الفاتورة: نفس الطلب مرتين = فاتورة واحدة ومخزون اتحرك مرة.
// ونفس المفتاح بجسم مختلف = 409 مش ثقة صامتة.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('../server/worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t31.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) {
  if (Number(f.slice(0, 3)) <= 12) continue;
  try { db.db.exec(fs.readFileSync('server/migrations/' + f, 'utf8')); } catch {}
}
const env = makeEnv(db);
const worker = (await import(W + '?idem=' + Date.now())).default;
const uid = db.db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get().id;
db.db.prepare("UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?").run(hashPassword('testpass1'), uid);
const roles = Object.fromEntries(db.db.prepare('SELECT id,name FROM roles').all().map(r => [r.name, r.id]));
db.db.prepare('DELETE FROM user_roles WHERE user_id=?').run(uid);
db.db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?,?)').run(uid, roles.manager);
async function call(m, p, { body, cookie, key } = {}) {
  const h = {}; if (cookie) h.Cookie = cookie; let b;
  if (body !== undefined) { h['content-type'] = 'application/json'; b = JSON.stringify(body); }
  if (key) h['idempotency-key'] = key;
  const r = await worker.fetch(new Request('https://misk.test' + p, { method: m, headers: h, body: b }), env);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, json: j, headers: r.headers };
}
const lg = await call('POST', '/api/login', { body: { username: 'admin', password: 'testpass1' } });
const cookie = (lg.headers.get('set-cookie') || '').split(';')[0];
await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 500 } });
const now = new Date().toISOString();
const pid = Number(db.db.prepare("INSERT INTO products (name,kind,unit,stock_qty,cost_per_unit,avg_cost,last_cost,sale_price,category,min_qty,pack_unit,pack_factor,pack_price,allow_pack_break,created_at,updated_at,active) VALUES ('عود','resale','قطعة',50,40,40,40,100,'عطور',0,'',0,0,0,?,?,1)").run(now, now).lastInsertRowid);
const stock = () => db.db.prepare('SELECT stock_qty FROM products WHERE id=?').get(pid).stock_qty;
const salesCount = () => db.db.prepare('SELECT COUNT(*) n FROM sales').get().n;
const movements = () => db.db.prepare('SELECT COUNT(*) n FROM stock_movements').get().n;

const body = { items: [{ type: 'item', product_id: pid, qty: 2, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash' };
const key = 'sale-test-key-1';

console.log('before      : stock', stock(), '| sales', salesCount(), '| movements', movements());
const a = await call('POST', '/api/sales', { cookie, body, key });
console.log('first  ->', a.status, JSON.stringify(a.json).slice(0, 90), '| stock', stock(), '| sales', salesCount(), '| movements', movements());
const b = await call('POST', '/api/sales', { cookie, body, key });
console.log('repeat ->', b.status, JSON.stringify(b.json).slice(0, 90), '| stock', stock(), '| sales', salesCount(), '| movements', movements());

/* القياس بعد التكرار مباشرة، قبل أي فاتورة تانية */
const afterRepeat = { stock: Number(stock()), sales: salesCount(), movements: movements() };

const conflictBody = { items: [{ type: 'item', product_id: pid, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }], payment_method: 'cash' };
const c = await call('POST', '/api/sales', { cookie, body: conflictBody, key });
console.log('same key, different body ->', c.status, JSON.stringify(c.json).slice(0, 120));

const d = await call('POST', '/api/sales', { cookie, body, key: 'sale-test-key-2' });
console.log('different key ->', d.status, '| sales', salesCount());

const okOneInvoice = a.status === 200 && b.status === 200 && b.json.duplicate === true
  && afterRepeat.sales === 1 && afterRepeat.stock === 48 && afterRepeat.movements === 1
  && c.status === 409 && d.status === 200;
console.log(okOneInvoice ? '\nPASS: نفس المفتاح = فاتورة واحدة ومخزون مرة، ونفس المفتاح بجسم مختلف = 409' : '\nFAIL');
process.exit(okOneInvoice ? 0 : 1);
