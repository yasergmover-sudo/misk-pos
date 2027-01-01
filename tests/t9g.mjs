import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href
  : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t9g.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath); db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) { if (Number(f.slice(0,3))<=12) continue; try { db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8')); } catch {} }
const env = makeEnv(db); const worker = (await import(W + '?g=' + Date.now())).default;
async function call(m,p,{body,cookie}={}){const h={};if(cookie)h.Cookie=cookie;let b;if(body!==undefined){h['content-type']='application/json';b=JSON.stringify(body);}const r=await worker.fetch(new Request('https://misk.test'+p,{method:m,headers:h,body:b}),env);const t=await r.text();let j;try{j=JSON.parse(t);}catch{j=t;}return{status:r.status,json:j,headers:r.headers};}
const uid = db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hashPassword('testpass1'), uid);
const roles = Object.fromEntries(db.db.prepare(`SELECT id, name FROM roles`).all().map(r=>[r.name,r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`).run(uid, roles.manager);
const lg = await call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
const cookie = (lg.headers.get('set-cookie')||'').split(';')[0];
const o = await call('POST','/api/shifts/open',{cookie,body:{opening_float:500}});
const id = o.json.shift.id;
let r = await call('POST',`/api/shifts/${id}/close`,{cookie,body:{counted_cash:505}});
console.log('close with +5 and no note ->', r.status, JSON.stringify(r.json).slice(0,140));
r = await call('POST',`/api/shifts/${id}/close`,{cookie,body:{counted_cash:505, close_note:'فرق فكة'}});
console.log('close with +5 and note ->', r.status, 'stored', r.json?.shift?.expected_cash, 'diff', r.json?.shift?.difference);
r = await call('POST',`/api/shifts/${id}/close`,{cookie,body:{counted_cash:500, close_note:''}});
console.log('second close ->', r.status, JSON.stringify(r.json).slice(0,100));
