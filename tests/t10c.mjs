import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href
  : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t10c.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath); db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) { if (Number(f.slice(0,3))<=12) continue; try { db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8')); } catch {} }
const env = makeEnv(db); const worker = (await import(W + '?r=' + Date.now())).default;
async function call(m,p,{body,cookie}={}){const h={};if(cookie)h.Cookie=cookie;let b;if(body!==undefined){h['content-type']='application/json';b=JSON.stringify(body);}const r=await worker.fetch(new Request('https://misk.test'+p,{method:m,headers:h,body:b}),env);const t=await r.text();let j;try{j=JSON.parse(t);}catch{j=t;}return{status:r.status,json:j,headers:r.headers};}
const now = new Date().toISOString();
const uid = db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hashPassword('testpass1'), uid);
const roles = Object.fromEntries(db.db.prepare(`SELECT id, name FROM roles`).all().map(r=>[r.name,r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`).run(uid, roles.manager);
const lg = await call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
const cookie = (lg.headers.get('set-cookie')||'').split(';')[0];
await call('POST','/api/shifts/open',{cookie,body:{opening_float:1000}});
const mkp = (n) => Number(db.db.prepare(`INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, avg_cost, sale_price, category, min_qty, pack_unit, pack_factor, pack_price, allow_pack_break, created_at, updated_at, active) VALUES (?, 'resale','قطعة',0,40,40,100,'عطور',0,'',0,0,0,?,?,1)`).run(n, now, now).lastInsertRowid);
const A = mkp('صنف أ'), B = mkp('صنف ب');
const sup = await call('POST','/api/suppliers',{cookie,body:{name:'مورد',phone:'01000000000'}});
const supId = sup.json.supplier.id;

async function openPurchase(lines) {
  const total = lines.reduce((s,l)=>s+l.qty*l.cost,0);
  const r = db.db.prepare(`INSERT INTO purchases (number, supplier_id, purchase_date, subtotal, discount, total, paid, remaining, payment_method, status, note, created_at, updated_at) VALUES (?,?,?,?,0,?,0,?,'credit','open','',?,?)`).run('P-'+Math.random().toString(16).slice(2,8), supId, '2027-01-01', total, total, total, now, now);
  const id = Number(r.lastInsertRowid);
  const ids = lines.map(l => Number(db.db.prepare(`INSERT INTO purchase_items (purchase_id, product_id, qty, received_qty, unit_cost, line_total) VALUES (?,?,?,0,?,?)`).run(id, l.pid, l.qty, l.cost, l.qty*l.cost).lastInsertRowid));
  return { id, ids };
}
const st = (pid) => db.db.prepare('SELECT stock_qty, avg_cost FROM products WHERE id=?').get(pid);

console.log('--- same product on two lines, received in one request');
const p1 = await openPurchase([{ pid: A, qty: 5, cost: 100 }, { pid: A, qty: 5, cost: 100 }]);
let r = await call('POST', `/api/purchases/${p1.id}/receive`, { cookie, body: {} });
console.log('  receive ->', r.status, 'received lines', r.json.received?.length, '| stock', JSON.stringify(st(A)), '(expected 10)');
console.log('  ledger', JSON.stringify(db.db.prepare('SELECT SUM(qty) q FROM stock_movements WHERE product_id=?').get(A)));

console.log('--- two different products on two lines, received in one request');
const p2 = await openPurchase([{ pid: A, qty: 3, cost: 100 }, { pid: B, qty: 7, cost: 20 }]);
r = await call('POST', `/api/purchases/${p2.id}/receive`, { cookie, body: {} });
console.log('  receive ->', r.status, '| A', JSON.stringify(st(A)), '| B', JSON.stringify(st(B)));

console.log('--- stock valuation vs avg cost');
const rep = await call('GET','/api/reports?range=today',{cookie});
console.log('  stock.value', rep.json.stock.value, '| products', JSON.stringify(db.db.prepare('SELECT name, stock_qty, cost_per_unit, avg_cost FROM products').all()));
const expectedValue = db.db.prepare('SELECT SUM(stock_qty*avg_cost) v, SUM(stock_qty*cost_per_unit) v2 FROM products').get();
console.log('  value by avg_cost', expectedValue.v, '| by cost_per_unit', expectedValue.v2);
