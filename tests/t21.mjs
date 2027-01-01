import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const dbPath='/tmp/misk-t21.sqlite'; try{fs.unlinkSync(dbPath);}catch{}
const db=new D1(dbPath); db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql','utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f=>f.endsWith('.sql')).sort()){ if(Number(f.slice(0,3))<=12) continue; try{db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8'));}catch{} }
const env=makeEnv(db);
const worker=(await import(W+'?s='+Date.now())).default;
const now=new Date().toISOString();
const uid=db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hashPassword('testpass1'),uid);
const roles=Object.fromEntries(db.db.prepare(`SELECT id,name FROM roles`).all().map(r=>[r.name,r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?,?)`).run(uid,roles.manager);
async function call(m,p,{body,cookie}={}){const h={};if(cookie)h.Cookie=cookie;let b;if(body!==undefined){h['content-type']='application/json';b=JSON.stringify(body);}const r=await worker.fetch(new Request('https://misk.test'+p,{method:m,headers:h,body:b}),env);return r;}
const lg=await call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
const cookie=(lg.headers.get('set-cookie')||'').split(';')[0];
const H=['x-content-type-options','x-frame-options','referrer-policy','permissions-policy','strict-transport-security'];
function hdrs(r){return Object.fromEntries(H.map(h=>[h,r.headers.get(h)]).filter(([,v])=>v));}
let r = await call('GET','/api/state',{cookie});
console.log('api/state', r.status, JSON.stringify(hdrs(r)), 'cache-control:', r.headers.get('cache-control'));
db.db.exec('DROP TABLE notifications');
r = await call('GET','/api/notifications',{cookie});
console.log('500 path ', r.status, JSON.stringify(hdrs(r)));
// asset paths
env.ASSETS = { async fetch(req){ const u=new URL(req.url);
  if (u.pathname.endsWith('.html')) return new Response('<html>ok</html>',{status:200,headers:{'content-type':'text/html'}});
  if (u.pathname.endsWith('.js')) return new Response('console.log(1)',{status:200,headers:{'content-type':'text/javascript'}});
  return new Response('nope',{status:404});
}};
for (const p of ['/index.html','/js/app.js','/js/app.js?v=abc123','/missing.png']) {
  r = await call('GET',p);
  console.log(p.padEnd(22), r.status, '| cache-control:', r.headers.get('cache-control'), '| x-frame:', r.headers.get('x-frame-options'), '| body:', (await r.text()).slice(0,20));
}
// 304 from the edge
env.ASSETS = { async fetch(){ return new Response(null,{status:304,headers:{etag:'"x"'}}); } };
try { r = await call('GET','/js/app.js?v=1'); console.log('304 ->', r.status, 'cache-control:', r.headers.get('cache-control')); }
catch(e){ console.log('304 -> THROWS', e.message); }
// HEAD
env.ASSETS = { async fetch(){ return new Response('body',{status:200,headers:{'content-type':'text/html'}}); } };
try { r = await call('HEAD','/index.html'); console.log('HEAD ->', r.status, (await r.text()).length); } catch(e){ console.log('HEAD -> THROWS', e.message); }
