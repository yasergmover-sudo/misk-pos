/* auth matrix: real API paths without a session must be 401, not 404 */
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const p='/tmp/misk-t25.sqlite'; try{fs.unlinkSync(p);}catch{}
const db=new D1(p); db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql','utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f=>f.endsWith('.sql')).sort()){ if(Number(f.slice(0,3))<=12) continue; try{db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8'));}catch{} }
const env=makeEnv(db); const worker=(await import(W+'?a='+Date.now())).default;
async function call(m,path,{cookie,body}={}){const h={};if(cookie)h.Cookie=cookie;let b;if(body!==undefined){h['content-type']='application/json';b=JSON.stringify(body);}const r=await worker.fetch(new Request('https://misk.test'+path,{method:m,headers:h,body:b}),env);const t=await r.text();let j;try{j=JSON.parse(t);}catch{j=t;}return{status:r.status,json:j};}
const now=new Date().toISOString();
const uid=db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hashPassword('testpass1'),uid);
const roles=Object.fromEntries(db.db.prepare(`SELECT id,name FROM roles`).all().map(r=>[r.name,r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?,?)`).run(uid,roles.manager);
const REAL=['/api/state','/api/me','/api/sales','/api/report','/api/reports','/api/customers','/api/products','/api/suppliers','/api/users','/api/settings','/api/backup/export','/api/notifications','/api/shifts/current','/api/expenses','/api/purchases','/api/audit'];
const FAKE=['/api/nope','/api/sales/999999','/api/customers/999999','/api/definitely-not-a-route'];
console.log('=== unauthenticated GET on REAL api paths (must be 401)');
let bad=[];
for (const path of REAL){ const r=await call('GET',path); const tag = r.status===401?'401':'!! '+r.status; if(r.status!==401) bad.push(path+':'+r.status); console.log(' ', path.padEnd(24), tag, JSON.stringify(r.json).slice(0,60)); }
console.log('=== unauthenticated GET on FAKE api paths');
for (const path of FAKE){ const r=await call('GET',path); console.log(' ', path.padEnd(28), r.status, JSON.stringify(r.json).slice(0,60)); }
console.log('=== unauthenticated writes on REAL paths (must be 401)');
for (const [m,path] of [['POST','/api/sales'],['PUT','/api/settings'],['POST','/api/users'],['DELETE','/api/customers/1'],['POST','/api/backup/restore'],['POST','/api/backup/export']]){ const r=await call(m,path,{body:{}}); console.log(' ', (m+' '+path).padEnd(30), r.status, JSON.stringify(r.json).slice(0,50)); }
console.log('=== forged / expired cookie');
for (const c of ['misk_session=deadbeef','misk_session=','session=1']) { const r=await call('GET','/api/state',{cookie:c}); console.log('  cookie', JSON.stringify(c).padEnd(28), r.status); }
console.log('=== summary: real paths that did NOT answer 401:', bad.length? bad.join(', ') : 'none');
