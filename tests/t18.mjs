import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t18.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath); db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) { if (Number(f.slice(0,3))<=12) continue; try { db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8')); } catch {} }
// simulate a LIVE shop DB: 010 already created error_log in the OLD shape before 044 ever ran
db.db.exec('DROP TABLE IF EXISTS error_log');
db.db.exec('CREATE TABLE error_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, method TEXT, path TEXT, message TEXT, stack TEXT)');
console.log('error_log columns on a live DB:', db.db.prepare("PRAGMA table_info(error_log)").all().map(c=>c.name).join(','));
// 044 is IF NOT EXISTS -> re-running it changes nothing:
db.db.exec(fs.readFileSync('server/migrations/044-error-log.sql','utf8'));
console.log('after re-running 044:', db.db.prepare("PRAGMA table_info(error_log)").all().map(c=>c.name).join(','));
const env = makeEnv(db); const worker = (await import(W + '?z=' + Date.now())).default;
async function call(m,p,{body,cookie}={}){const h={};if(cookie)h.Cookie=cookie;let b;if(body!==undefined){h['content-type']='application/json';b=JSON.stringify(body);}const r=await worker.fetch(new Request('https://misk.test'+p,{method:m,headers:h,body:b}),env);const t=await r.text();let j;try{j=JSON.parse(t);}catch{j=t;}return{status:r.status,json:j,headers:r.headers};}
const now=new Date().toISOString();
const uid=db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hashPassword('testpass1'), uid);
const roles=Object.fromEntries(db.db.prepare(`SELECT id,name FROM roles`).all().map(r=>[r.name,r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?,?)`).run(uid, roles.manager);
const lg=await call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
const cookie=(lg.headers.get('set-cookie')||'').split(';')[0];
console.log('--- trigger a 500 on a live-shaped DB');
db.db.exec('DROP TABLE notifications');
const r = await call('GET','/api/notifications',{cookie});
console.log('  response', r.status, JSON.stringify(r.json));
console.log('  error_log rows:', db.db.prepare('SELECT COUNT(*) n FROM error_log').get().n);
// and the state path (used on every page load)
const st = await call('GET','/api/state',{cookie});
console.log('  /api/state', st.status);
console.log('  error_log rows after state:', db.db.prepare('SELECT COUNT(*) n FROM error_log').get().n);
