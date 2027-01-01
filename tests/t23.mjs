import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const dbPath='/tmp/misk-t23.sqlite'; try{fs.unlinkSync(dbPath);}catch{}
const db=new D1(dbPath); db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql','utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f=>f.endsWith('.sql')).sort()){ if(Number(f.slice(0,3))<=12) continue; try{db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8'));}catch{} }
const env=makeEnv(db); const worker=(await import(W+'?t='+Date.now())).default;
async function call(m,p,{body,cookie}={}){const h={};if(cookie)h.Cookie=cookie;let b;if(body!==undefined){h['content-type']='application/json';b=JSON.stringify(body);}const r=await worker.fetch(new Request('https://misk.test'+p,{method:m,headers:h,body:b}),env);const t=await r.text();let j;try{j=JSON.parse(t);}catch{j=t;}return{status:r.status,json:j,headers:r.headers};}
const now=new Date().toISOString();
const uid=db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hashPassword('testpass1'),uid);
const roles=Object.fromEntries(db.db.prepare(`SELECT id,name FROM roles`).all().map(r=>[r.name,r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?,?)`).run(uid,roles.manager);
const lg=await call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
console.log('1) login user payload keys:', JSON.stringify(Object.keys(lg.json?.user||{})), '| id =', JSON.stringify(lg.json?.user?.id));
const me=await call('GET','/api/me',{cookie:(lg.headers.get('set-cookie')||'').split(';')[0]});
console.log('   /api/me user.id =', JSON.stringify(me.json?.user?.id), '| typeof', typeof me.json?.user?.id);
const cookie=(lg.headers.get('set-cookie')||'').split(';')[0];
await call('POST','/api/shifts/open',{cookie,body:{opening_float:0}});
const pid=Number(db.db.prepare(`INSERT INTO products (name,kind,unit,stock_qty,cost_per_unit,avg_cost,sale_price,category,min_qty,pack_unit,pack_factor,pack_price,allow_pack_break,created_at,updated_at,active) VALUES ('عود','resale','قطعة',100,40,40,100,'عطور',0,'',0,0,0,?,?,1)`).run(now,now).lastInsertRowid);
const cust=Number(db.db.prepare(`INSERT INTO customers (name,phone,balance,created_at,updated_at) VALUES ('عميل','0199',0,?,?)`).run(now,now).lastInsertRowid);
const s=await call('POST','/api/sales',{cookie,body:{items:[{type:'item',product_id:pid,qty:1,price:100,discount:{mode:'amount',value:0}}],payment_method:'cash',paid:40,customer_id:cust}});
const sid=s.json.sale.id;
const c=await call('POST',`/api/sales/${sid}/cancel`,{cookie,body:{reason:'إلغاء بعد دفع جزئي'}});
console.log('2) sale 100 paid 40 then cancel ->', c.status, 'cash_back', c.json.cash_back);
const bal=db.db.prepare('SELECT balance FROM customers WHERE id=?').get(cust).balance;
const st=await call('GET',`/api/customers/${cust}`,{cookie});
const rows=st.json?.statement?.rows || st.json?.rows || [];
console.log('   statement status', st.status, '| lines', rows.length);
for (const r of rows) console.log('     ', JSON.stringify({kind:r.kind, ref:r.ref, debit:r.debit, credit:r.credit, balance:r.balance}));
console.log('   closing (last balance):', rows.length? rows[rows.length-1].balance : null, '| customer.balance in DB:', bal, '| response balance:', JSON.stringify(st.json?.balance ?? st.json?.statement?.balance));
const rep=await call('GET','/api/reports?range=today',{cookie});
console.log('3) report cancellations:', JSON.stringify(rep.json?.cancellations));
console.log('   report today sales:', JSON.stringify(rep.json?.today_totals ?? rep.json?.totals));
console.log('--- statement raw keys:', JSON.stringify(Object.keys(st.json||{})));
console.log('--- statement raw:', JSON.stringify(st.json).slice(0,900));
