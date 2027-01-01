/* Q: does POST/PUT /api/settings still accept a non-empty products array and overwrite prices? */
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const p='/tmp/misk-t27.sqlite'; try{fs.unlinkSync(p);}catch{}
const db=new D1(p); db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql','utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f=>f.endsWith('.sql')).sort()){ if(Number(f.slice(0,3))<=12) continue; try{db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8'));}catch{} }
const env=makeEnv(db); const worker=(await import(W+'?s='+Date.now())).default;
async function call(m,path,{cookie,body}={}){const h={};if(cookie)h.Cookie=cookie;let b;if(body!==undefined){h['content-type']='application/json';b=JSON.stringify(body);}const r=await worker.fetch(new Request('https://misk.test'+path,{method:m,headers:h,body:b}),env);const t=await r.text();let j;try{j=JSON.parse(t);}catch{j=t;}return{status:r.status,json:j,headers:r.headers};}
const now=new Date().toISOString();
const uid=db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hashPassword('testpass1'),uid);
const roles=Object.fromEntries(db.db.prepare(`SELECT id,name FROM roles`).all().map(r=>[r.name,r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?,?)`).run(uid,roles.manager);
const lg=await call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
const cookie=(lg.headers.get('set-cookie')||'').split(';')[0];
const pid=Number(db.db.prepare(`INSERT INTO products (name,kind,unit,stock_qty,cost_per_unit,avg_cost,sale_price,category,min_qty,pack_unit,pack_factor,pack_price,allow_pack_break,created_at,updated_at,active) VALUES ('عود','resale','قطعة',10,40,40,100,'عطور',0,'',0,0,0,?,?,1)`).run(now,now).lastInsertRowid);
const read=()=>db.db.prepare('SELECT sale_price, cost_per_unit, avg_cost FROM products WHERE id=?').get(pid);
console.log('A) start:', JSON.stringify(read()));
const stA=await call('GET','/api/state',{cookie});
const stale=(stA.json.products||[]).map(p=>({...p}));   // complete, well-formed, but with the OLD prices
// the screen changes the price through the products screen
const st0=await call('GET','/api/state',{cookie});
const fresh=(st0.json.products||[]).map(p=>({...p}));
const mine=fresh.find(p=>Number(p.id)===pid); if(mine){mine.sale_price=150; mine.cost_per_unit=55;}
let r=await call('POST','/api/state',{cookie,body:{settings:st0.json.settings,products:fresh}});
console.log('B) products screen (save state) ->', r.status, JSON.stringify(read()));
// an old tab saves settings carrying its stale product list
r=await call('POST','/api/state',{cookie,body:{settings:st0.json.settings,products:stale}});
console.log('C) settings with a full stale products array ->', r.status, JSON.stringify(r.json).slice(0,80));
const after=read();
console.log('D) after:', JSON.stringify(after));
console.log('ANSWER: settings overwrites prices with a non-empty products array?', (after.sale_price===100||after.cost_per_unit===40) ? 'YES' : 'NO');
// control: empty array must be harmless
r=await call('POST','/api/state',{cookie,body:{settings:st0.json.settings,products:fresh}});
r=await call('POST','/api/state',{cookie,body:{settings:st0.json.settings,products:[]}});
console.log('E) settings with products: [] ->', r.status, JSON.stringify(read()));
// malformed array is a different thing: shape validation
r=await call('POST','/api/state',{cookie,body:{settings:st0.json.settings,products:[{id:pid,name:'عود'}]}});
console.log('F) malformed product row ->', r.status, JSON.stringify(r.json).slice(0,60), '| prices', JSON.stringify(read()));
