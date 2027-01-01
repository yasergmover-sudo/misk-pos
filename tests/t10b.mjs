import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href
  : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t10b.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath); db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) { if (Number(f.slice(0,3))<=12) continue; try { db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8')); } catch {} }
const env = makeEnv(db); const worker = (await import(W + '?q=' + Date.now())).default;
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
const pid = Number(db.db.prepare(`INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, avg_cost, sale_price, category, min_qty, pack_unit, pack_factor, pack_price, allow_pack_break, created_at, updated_at, active) VALUES ('عود','resale','قطعة',0,40,40,100,'عطور',0,'',0,0,0,?,?,1)`).run(now, now).lastInsertRowid);
const sup = await call('POST','/api/suppliers',{cookie,body:{name:'مورد',phone:'01000000000'}});
const supId = sup.json?.supplier?.id ?? sup.json?.id; console.log('supplier', sup.status, JSON.stringify(sup.json).slice(0,120));
const prod = () => db.db.prepare('SELECT stock_qty, cost_per_unit, avg_cost, last_cost FROM products WHERE id=?').get(pid);
// legacy open purchase with 2 lines of 5 @ 100
const insP = db.db.prepare(`INSERT INTO purchases (number, supplier_id, purchase_date, subtotal, discount, total, paid, remaining, payment_method, status, note, created_at, updated_at) VALUES ('P-1',?,?,1000,0,1000,0,1000,'credit','open','',?,?)`).run(supId,'2027-01-01',now,now);
const purId = Number(insP.lastInsertRowid);
const l1 = Number(db.db.prepare(`INSERT INTO purchase_items (purchase_id, product_id, qty, received_qty, unit_cost, line_total) VALUES (?,?,5,0,100,500)`).run(purId,pid).lastInsertRowid);
const l2 = Number(db.db.prepare(`INSERT INTO purchase_items (purchase_id, product_id, qty, received_qty, unit_cost, line_total) VALUES (?,?,5,0,100,500)`).run(purId,pid).lastInsertRowid);
console.log('lines', l1, l2, '| product', JSON.stringify(prod()));
let r = await call('POST',`/api/purchases/${purId}/receive`,{cookie,body:{items:[{id:l1,qty:3}]}});
console.log('receive 3 of line1 ->', r.status, JSON.stringify(r.json).slice(0,140), '| stock', prod().stock_qty, 'avg', prod().avg_cost);
r = await call('POST',`/api/purchases/${purId}/receive`,{cookie,body:{items:[{id:l1,qty:3}]}});
console.log('receive 3 more of line1 (only 2 left) ->', r.status, JSON.stringify(r.json).slice(0,160), '| stock', prod().stock_qty);
r = await call('POST',`/api/purchases/${purId}/receive`,{cookie,body:{}});
console.log('receive the rest ->', r.status, JSON.stringify(r.json).slice(0,160), '| stock', prod().stock_qty, 'avg', prod().avg_cost);
r = await call('POST',`/api/purchases/${purId}/receive`,{cookie,body:{}});
console.log('receive again (nothing outstanding) ->', r.status, JSON.stringify(r.json).slice(0,140), '| stock', prod().stock_qty);
console.log('purchase status', JSON.stringify(db.db.prepare('SELECT status, paid, remaining FROM purchases WHERE id=?').get(purId)));
console.log('movements', JSON.stringify(db.db.prepare("SELECT movement_type, qty, unit_cost FROM stock_movements WHERE product_id=? ORDER BY id").all(pid)));
r = await call('POST',`/api/purchases/${purId}/cancel`,{cookie,body:{}});
console.log('cancel after receiving ->', r.status, JSON.stringify(r.json).slice(0,120));
