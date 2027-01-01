/* Q: can ANY request still revert a shop's prices?
   Contract under test (packages 22-24):
     - a products write needs an explicit intent flag
     - settings + products without the flag must NOT write products
   The test tries every shape a real client could send and prints the price after each. */
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const p='/tmp/misk-t27.sqlite'; try{fs.unlinkSync(p);}catch{}
const db=new D1(p); db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql','utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f=>f.endsWith('.sql')).sort()){ if(Number(f.slice(0,3))<=12) continue; try{db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8'));}catch{} }
const env=makeEnv(db); const worker=(await import(W+'?v='+Date.now())).default;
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
const price=()=>{const r=db.db.prepare('SELECT sale_price, cost_per_unit FROM products WHERE id=?').get(pid);return `${r.sale_price}/${r.cost_per_unit}`;};
const st0=await call('GET','/api/state',{cookie});
const settings=st0.json.settings;
const stale=(st0.json.products||[]).map(x=>({...x}));      // complete, well-formed, OLD prices (100/40)
const fresh=stale.map(x=>Number(x.id)===pid?{...x,sale_price:150,cost_per_unit:55}:x);
async function raise(){ const r=await call('POST','/api/state',{cookie,body:{settings,products:fresh}}); return r; }
const RESULT={};
const setPrice=(v,c)=>db.db.prepare('UPDATE products SET sale_price=?, cost_per_unit=? WHERE id=?').run(v,c,pid);
async function trial(key,label, body){
  setPrice(150,55);                      // every trial starts from 150/55, set directly in the DB
  const r = await call('POST','/api/state',{cookie,body});
  const msg = r.json?.error || (r.json?.ok ? 'ok' : JSON.stringify(r.json).slice(0,40));
  const after = price();
  RESULT[key] = {status:r.status, price:after, msg};
  console.log('  '+label.padEnd(52), String(r.status).padEnd(4), '->', after, '|', msg);
  return r;
}
console.log('A) a normal products write (price 100/40 -> 150/55)');
setPrice(100,40);
const a1 = await raise();
console.log('   {settings, products} ->', a1.status, '| price now', price(), '(150/55 means products were written)');
console.log('B) requests that must NOT revert the price');
const b1 = await trial('b1','settings + full stale products, no flag', {settings, products: stale});
const b2 = await trial('b2','settings + full stale products, intent:"settings"', {settings, products: stale, intent:'settings'});
const b3 = await trial('b3','settings only', {settings});
const b4 = await trial('b4','settings + products: []', {settings, products: []});
const b5 = await trial('b5','stale products only, no settings, no flag', {products: stale});
const b6 = await trial('b6','stale products only, no settings, intent:"products"', {products: stale, intent:'products'});
console.log('C) explicit products write with the flag');
const c1 = await trial('c1','products + intent:"products"', {products: stale, intent:'products'});
console.log('D) products-only with no settings (should still work)');
const d1 = await trial('d1','products only (no settings key)', {products: fresh});
const d2 = await trial('d2','products + intent:"products" (no settings)', {products: fresh, intent:'products'});
console.log('\n=== VERDICT');
console.log('  final price:', price());
const reverted = k => RESULT[k].price === '100/40';
console.log('  settings+products without flag reverted the price?', reverted('b1') ? 'YES' : 'NO (status '+RESULT['b1'].status+', price '+RESULT['b1'].price+')');
console.log('  intent:"settings" + products reverted the price?', reverted('b2') ? 'YES' : 'NO (status '+RESULT['b2'].status+')');
console.log('  products-only without flag reverted the price?', reverted('b5') ? 'YES' : 'NO (status '+RESULT['b5'].status+')');
console.log('  products-only without flag SAVED the price?', (RESULT['d1'].status===200 && RESULT['d1'].price==='150/55') ? 'YES' : 'NO (status '+RESULT['d1'].status+')');
console.log('  products + intent:"products" SAVED the price?', (RESULT['c1'].status===200 && RESULT['c1'].price==='150/55') ? 'YES' : 'NO (status '+RESULT['c1'].status+')');
console.log('  ANY request without an explicit products intent can revert prices?', (reverted('b1')||reverted('b2')||reverted('b5')) ? 'YES' : 'NO');
