import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const dbPath='/tmp/misk-t20b.sqlite'; try{fs.unlinkSync(dbPath);}catch{}
const db=new D1(dbPath); db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql','utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f=>f.endsWith('.sql')).sort()){ if(Number(f.slice(0,3))<=12) continue; try{db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8'));}catch{} }
const env=makeEnv(db); const worker=(await import(W+'?d='+Date.now())).default;
async function call(m,p,{body,cookie}={}){const h={};if(cookie)h.Cookie=cookie;let b;if(body!==undefined){h['content-type']='application/json';b=JSON.stringify(body);}const r=await worker.fetch(new Request('https://misk.test'+p,{method:m,headers:h,body:b}),env);const t=await r.text();let j;try{j=JSON.parse(t);}catch{j=t;}return{status:r.status,json:j,headers:r.headers};}
const now=new Date().toISOString();
const uid=db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='cashier', active=1, must_change_password=0, username='cashier1' WHERE id=?`).run(hashPassword('testpass1'),uid);
const roles=Object.fromEntries(db.db.prepare(`SELECT id,name FROM roles`).all().map(r=>[r.name,r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?,?)`).run(uid,roles.cashier);
const lg=await call('POST','/api/login',{body:{username:'cashier1',password:'testpass1'}});
const cookie=(lg.headers.get('set-cookie')||'').split(';')[0];
await call('POST','/api/shifts/open',{cookie,body:{opening_float:500}});
const pid=Number(db.db.prepare(`INSERT INTO products (name,kind,unit,stock_qty,cost_per_unit,avg_cost,sale_price,category,min_qty,pack_unit,pack_factor,pack_price,allow_pack_break,created_at,updated_at,active) VALUES ('عود','resale','قطعة',100,40,40,100,'عطور',0,'',0,0,0,?,?,1)`).run(now,now).lastInsertRowid);
const line=(over={})=>({type:'item',product_id:pid,qty:1,price:100,discount:{mode:'amount',value:0},...over});
console.log('cashier invoice discount 50 ->', JSON.stringify((await call('POST','/api/sales',{cookie,body:{items:[line()],discount:50,payment_method:'cash'}})).json));
let r = await call('POST','/api/sales',{cookie,body:{items:[line({discount:{mode:'amount',value:100}})],payment_method:'cash'}});
console.log('cashier line discount 100% ->', r.status, JSON.stringify(r.json?.sale ? {total:r.json.sale.total, profit:r.json.sale.profit} : r.json));
r = await call('POST','/api/sales',{cookie,body:{items:[line({discount:{mode:'percent',value:100}})],payment_method:'cash'}});
console.log('cashier line discount 100% (percent) ->', r.status, JSON.stringify(r.json?.sale ? {total:r.json.sale.total} : r.json));
r = await call('POST','/api/sales',{cookie,body:{items:[line({discount_mode:'percent',discount_value:100})],payment_method:'cash'}});
console.log('cashier flat discount_mode fields ->', r.status, JSON.stringify(r.json?.sale ? {total:r.json.sale.total} : r.json));
console.log('cashier sets paid > total ->', JSON.stringify((await call('POST','/api/sales',{cookie,body:{items:[line()],payment_method:'cash',paid:1000}})).json?.sale?.paid));
