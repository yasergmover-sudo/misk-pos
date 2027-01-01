// Purchase flow: creation, stock/cost, drawer, receiving, cancelling, supplier payment.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href
  : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t10.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath); db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) { if (Number(f.slice(0,3))<=12) continue; try { db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8')); } catch {} }
const env = makeEnv(db); const worker = (await import(W + '?p=' + Date.now())).default;
async function call(m,p,{body,cookie}={}){const h={};if(cookie)h.Cookie=cookie;let b;if(body!==undefined){h['content-type']='application/json';b=JSON.stringify(body);}const r=await worker.fetch(new Request('https://misk.test'+p,{method:m,headers:h,body:b}),env);const t=await r.text();let j;try{j=JSON.parse(t);}catch{j=t;}return{status:r.status,json:j,headers:r.headers};}
const now = new Date().toISOString();
const uid = db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hashPassword('testpass1'), uid);
const roles = Object.fromEntries(db.db.prepare(`SELECT id, name FROM roles`).all().map(r=>[r.name,r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`).run(uid, roles.manager);
const lg = await call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
const cookie = (lg.headers.get('set-cookie')||'').split(';')[0];
const o = await call('POST','/api/shifts/open',{cookie,body:{opening_float:1000}});
const shiftId = o.json.shift.id;
const pid = Number(db.db.prepare(`INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, avg_cost, sale_price, category, min_qty, pack_unit, pack_factor, pack_price, allow_pack_break, created_at, updated_at, active) VALUES ('عود','resale','قطعة',10,40,40,100,'عطور',0,'',0,0,0,?,?,1)`).run(now, now).lastInsertRowid);
const sup = await call('POST','/api/suppliers',{cookie,body:{name:'مورد تجربة',phone:'01000000000'}});
const supId = sup.json?.supplier?.id ?? sup.json?.id;
console.log('supplier', sup.status, JSON.stringify(sup.json).slice(0,120));
const prod = () => db.db.prepare('SELECT stock_qty, cost_per_unit, avg_cost, last_cost FROM products WHERE id=?').get(pid);
const drawer = () => db.db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind='cash_out' THEN amount ELSE 0 END),0) o, COALESCE(SUM(CASE WHEN kind='cash_in' THEN amount ELSE 0 END),0) i FROM drawer_movements WHERE shift_id=?`).get(shiftId);

console.log('\n--- 1) cash purchase: 10 @ 50 with discount 20, paid 480');
console.log('  product before', JSON.stringify(prod()));
let p1 = await call('POST','/api/purchases',{cookie,body:{supplier_id:supId,items:[{product_id:pid,qty:10,unit_cost:50}],discount:20,paid:480,payment_method:'cash'}});
console.log('  purchase', p1.status, JSON.stringify(p1.json).slice(0,160));
console.log('  product after', JSON.stringify(prod()), '(stock 20, avg (10*40+10*50)/20 = 45)');
console.log('  drawer', JSON.stringify(drawer()), '| supplier_payments', db.db.prepare('SELECT COUNT(*) c, SUM(amount) a FROM supplier_payments').get().c, db.db.prepare('SELECT COALESCE(SUM(amount),0) a FROM supplier_payments').get().a);
console.log('  purchase row', JSON.stringify(db.db.prepare('SELECT subtotal, discount, total, paid, remaining, status FROM purchases').get()));

console.log('\n--- 2) credit purchase then paySupplier cash');
let p2 = await call('POST','/api/purchases',{cookie,body:{supplier_id:supId,items:[{product_id:pid,qty:4,unit_cost:50}],paid:0,payment_method:'credit'}});
console.log('  purchase', p2.status, JSON.stringify(p2.json.purchase || p2.json).slice(0,120));
console.log('  supplier balance', db.db.prepare('SELECT COALESCE(SUM(remaining),0) r FROM purchases WHERE supplier_id=?').get(supId).r);
const pay = await call('POST',`/api/suppliers/${supId}/pay`,{cookie,body:{amount:100,method:'cash'}});
console.log('  pay 100 cash', pay.status, JSON.stringify(pay.json).slice(0,120), '| drawer', JSON.stringify(drawer()));
const over = await call('POST',`/api/suppliers/${supId}/pay`,{cookie,body:{amount:99999,method:'cash'}});
console.log('  overpay ->', over.status, JSON.stringify(over.json).slice(0,100));

console.log('\n--- 3) legacy open purchase: receive twice');
const insP = db.db.prepare(`INSERT INTO purchases (number, supplier_id, purchase_date, subtotal, discount, total, paid, remaining, payment_method, status, note, created_at, updated_at) VALUES ('P-LEGACY',?,?,1000,0,1000,0,1000,'credit','open','',?,?)`).run(supId, '2027-01-01', now, now);
const purId = Number(insP.lastInsertRowid);
db.db.prepare(`INSERT INTO purchase_items (purchase_id, product_id, qty, received_qty, unit_cost, line_total) VALUES (?,?,5,0,100,500)`).run(purId, pid);
db.db.prepare(`INSERT INTO purchase_items (purchase_id, product_id, qty, received_qty, unit_cost, line_total) VALUES (?,?,5,0,100,500)`).run(purId, pid);
let st = prod();
console.log('  stock before receive', st.stock_qty);
const r1 = await call('POST',`/api/purchases/${purId}/receive`,{cookie,body:{items:[{id:1,qty:5}]}});
console.log('  receive 5 of line1', r1.status, 'stock', prod().stock_qty, 'avg', prod().avg_cost);
const r2 = await call('POST',`/api/purchases/${purId}/receive`,{cookie,body:{items:[{id:1,qty:5}]}});
console.log('  receive line1 again (already received) ->', r2.status, JSON.stringify(r2.json).slice(0,140), 'stock', prod().stock_qty);
const r3 = await call('POST',`/api/purchases/${purId}/receive`,{cookie,body:{items:[{id:2,qty:9}]}});
console.log('  receive 9 of a 5 line ->', r3.status, JSON.stringify(r3.json).slice(0,140));

console.log('\n--- 4) cancel purchase with received items');
const c1 = await call('POST',`/api/purchases/${purId}/cancel`,{cookie,body:{}});
console.log('  cancel legacy (received 5) ->', c1.status, JSON.stringify(c1.json).slice(0,140));
console.log('  stock after', prod().stock_qty);
