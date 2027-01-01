/* CSP: what the worker sends now, and what an enforced policy would block */
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const p='/tmp/misk-t26.sqlite'; try{fs.unlinkSync(p);}catch{}
const db=new D1(p); db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql','utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f=>f.endsWith('.sql')).sort()){ if(Number(f.slice(0,3))<=12) continue; try{db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8'));}catch{} }
const env=makeEnv(db); const worker=(await import(W+'?c='+Date.now())).default;
const now=new Date().toISOString();
const uid=db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hashPassword('testpass1'),uid);
const roles=Object.fromEntries(db.db.prepare(`SELECT id,name FROM roles`).all().map(r=>[r.name,r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?,?)`).run(uid,roles.manager);
async function call(m,path,{cookie,body}={}){const h={};if(cookie)h.Cookie=cookie;let b;if(body!==undefined){h['content-type']='application/json';b=JSON.stringify(body);}const r=await worker.fetch(new Request('https://misk.test'+path,{method:m,headers:h,body:b}),env);return r;}
const lg=await call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
const cookie=(lg.headers.get('set-cookie')||'').split(';')[0];
env.ASSETS={async fetch(req){const u=new URL(req.url); return new Response(u.pathname.endsWith('.js')?'x=1':'<!doctype html><html></html>',{status:200,headers:{'content-type':u.pathname.endsWith('.js')?'text/javascript':'text/html; charset=utf-8'}});}};
const CSP=['content-security-policy','content-security-policy-report-only','x-xss-protection'];
for (const path of ['/','/js/app.js','/api/state']) {
  const r = await call('GET',path,{cookie});
  const h = Object.fromEntries(CSP.map(k=>[k,r.headers.get(k)]).filter(([,v])=>v));
  console.log(' ', path.padEnd(12), r.status, Object.keys(h).length? JSON.stringify(h) : '— no CSP header —');
  for (const [k,v] of Object.entries(h)) {
    const d = String(v).split(';').map(s=>s.trim()).filter(Boolean);
    console.log('     directives:', d.length);
    const scriptSrc = d.find(x=>/^script-src/.test(x)) || '';
    console.log('     script-src:', scriptSrc || '(not set)');
    if (/unsafe-eval/.test(scriptSrc)) console.log('     !! unsafe-eval in script-src');
    if (/unsafe-inline/.test(scriptSrc)) console.log('     !! unsafe-inline in script-src (policy would not stop injected inline scripts)');
    if (!/nonce-|sha256-|sha384-/.test(scriptSrc)) console.log('     note: no nonce/hash in script-src');
  }
}
// static analysis of what an enforced policy would hit
const idx = fs.readFileSync('public/index.html','utf8');
const inlineScripts = [...idx.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1].trim()).filter(Boolean);
console.log('=== public/index.html');
console.log('  inline <script> blocks with code:', inlineScripts.length, inlineScripts.length? '(first line: '+inlineScripts[0].split('\n')[0].trim().slice(0,50)+')' : '');
console.log('  inline event handlers (on*=):', (idx.match(/\son[a-z]+=/g)||[]).length);
console.log('  inline style attributes:', (idx.match(/\sstyle="/g)||[]).length);
let handlers=0, styles=0, files=0;
for (const f of fs.readdirSync('public/pages').filter(f=>f.endsWith('.js'))) {
  const s=fs.readFileSync('public/pages/'+f,'utf8'); files++;
  handlers += (s.match(/\son(click|change|input|submit|load|error)=/gi)||[]).length;
  styles += (s.match(/\sstyle="/g)||[]).length;
}
console.log('=== public/pages/*.js ('+files+' files): generated inline handlers', handlers, '| generated style=""', styles);
