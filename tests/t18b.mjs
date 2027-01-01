import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
import { buildDatabase } from './migrate.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('../server/worker.js', import.meta.url).href;
const dbPath='/tmp/misk-t18b.sqlite'; try{fs.unlinkSync(dbPath);}catch{}
const db=new D1(dbPath); db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql','utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f=>f.endsWith('.sql')).sort()){
  const n=Number(f.slice(0,3)); if(n<=12||n===44) continue;
  try{db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8'));}catch{}
}
db.db.exec('DROP TABLE IF EXISTS error_log');
db.db.exec('CREATE TABLE error_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, method TEXT, path TEXT, message TEXT, stack TEXT)');   // old shape, as on a live DB
console.log('044 on old shape ->', (()=>{try{db.db.exec(fs.readFileSync('server/migrations/044-error-log.sql','utf8'));return 'ok';}catch(e){return 'THROWS: '+e.message;}})());
db.db.exec(fs.readFileSync('server/migrations/045-report-indexes.sql','utf8'));
db.db.exec(fs.readFileSync('server/migrations/046-sale-cancellations.sql','utf8'));
const env=makeEnv(db); const worker=(await import(W+'?q='+Date.now())).default;
async function call(m,p,{body,cookie}={}){const h={};if(cookie)h.Cookie=cookie;let b;if(body!==undefined){h['content-type']='application/json';b=JSON.stringify(body);}const r=await worker.fetch(new Request('https://misk.test'+p,{method:m,headers:h,body:b}),env);const t=await r.text();let j;try{j=JSON.parse(t);}catch{j=t;}return{status:r.status,json:j,headers:r.headers};}
const now=new Date().toISOString();
const uid=db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hashPassword('testpass1'),uid);
const roles=Object.fromEntries(db.db.prepare(`SELECT id,name FROM roles`).all().map(r=>[r.name,r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?,?)`).run(uid,roles.manager);
const lg=await call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
const cookie=(lg.headers.get('set-cookie')||'').split(';')[0];
await call('POST','/api/shifts/open',{cookie,body:{opening_float:500}});
const pid=Number(db.db.prepare(`INSERT INTO products (name,kind,unit,stock_qty,cost_per_unit,avg_cost,sale_price,category,min_qty,pack_unit,pack_factor,pack_price,allow_pack_break,created_at,updated_at,active) VALUES ('عود','resale','قطعة',100,40,40,100,'عطور',0,'',0,0,0,?,?,1)`).run(now,now).lastInsertRowid);
const s=await call('POST','/api/sales',{cookie,body:{items:[{type:'item',product_id:pid,qty:1,price:100,discount:{mode:'amount',value:0}}],payment_method:'cash'}});
const c=await call('POST',`/api/sales/${s.json.sale.id}/cancel`,{cookie,body:{reason:'إلغاء'}});
console.log('cancel on old-shape error_log DB ->', c.status, JSON.stringify(c.json));
db.db.exec('DROP TABLE notifications');
const bad=await call('GET','/api/notifications',{cookie});
console.log('500 path ->', bad.status, JSON.stringify(bad.json));
console.log('error_log rows:', db.db.prepare('SELECT COUNT(*) n FROM error_log').get().n);
