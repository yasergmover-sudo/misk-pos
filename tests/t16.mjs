import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t16.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath); db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) { if (Number(f.slice(0,3))<=12) continue; try { db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8')); } catch (e) { console.log('MIGRATION FAIL', f, e.message); } }
const env = makeEnv(db); const worker = (await import(W + '?x=' + Date.now())).default;
async function call(m,p,{body,cookie}={}){const h={};if(cookie)h.Cookie=cookie;let b;if(body!==undefined){h['content-type']='application/json';b=JSON.stringify(body);}const r=await worker.fetch(new Request('https://misk.test'+p,{method:m,headers:h,body:b}),env);const t=await r.text();let j;try{j=JSON.parse(t);}catch{j=t;}return{status:r.status,json:j,headers:r.headers};}
const now = new Date().toISOString();
const uid = db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hashPassword('testpass1'), uid);
const roles = Object.fromEntries(db.db.prepare(`SELECT id, name FROM roles`).all().map(r=>[r.name,r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`).run(uid, roles.manager);
const lg = await call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
const cookie = (lg.headers.get('set-cookie')||'').split(';')[0];
await call('POST','/api/shifts/open',{cookie,body:{opening_float:500}});
const pid = Number(db.db.prepare(`INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, avg_cost, sale_price, category, min_qty, pack_unit, pack_factor, pack_price, allow_pack_break, created_at, updated_at, active) VALUES ('عود','resale','قطعة',100,40,40,100,'عطور',0,'',0,0,0,?,?,1)`).run(now, now).lastInsertRowid);
const cust = Number(db.db.prepare(`INSERT INTO customers (name, phone, balance, created_at, updated_at) VALUES ('عميل','0199',0,?,?)`).run(now, now).lastInsertRowid);

console.log('--- 1) error_id + error_log');
db.db.exec('DROP TABLE notifications');
const bad = await call('GET','/api/notifications',{cookie});
console.log('  response', bad.status, JSON.stringify(bad.json));
const logRow = db.db.prepare('SELECT id, level, message, method, path FROM error_log ORDER BY created_at DESC LIMIT 1').get();
console.log('  error_log row', JSON.stringify(logRow));
console.log('  leaks SQL text in response?', /no such table|SQLITE|sqlite/i.test(JSON.stringify(bad.json)));

console.log('--- 2) sale_cancellations rows');
const sell = (method, price, paid) => call('POST','/api/sales',{cookie,body:{items:[{type:'item',product_id:pid,qty:1,price,discount:{mode:'amount',value:0}}],payment_method:method,paid,customer_id:cust}});
const c1 = await sell('cash', 100, 100);
const c2 = await sell('card', 80, 80);
await call('POST',`/api/sales/${c1.json.sale.id}/cancel`,{cookie,body:{reason:'إلغاء كاش'}});
await call('POST',`/api/sales/${c2.json.sale.id}/cancel`,{cookie,body:{reason:'إلغاء كارت'}});
console.log('  sale_cancellations', JSON.stringify(db.db.prepare('SELECT amount, sale_total, method, reason FROM sale_cancellations').all()));

console.log('--- 3) invoice_no in /api/state');
const st = await call('GET','/api/state',{cookie});
console.log('  sales_today', JSON.stringify((st.json.sales_today||[]).map(s=>({invoice_no:s.invoice_no, total:s.total}))));

console.log('--- 4) returns_today only posted');
const ret = await call('POST','/api/returns',{cookie,body:{sale_id:(await sell('cash',50,50)).json.sale.id,reason:'مرتجع',items:[{sale_item_id:1,qty:1}]}});
db.db.prepare("UPDATE returns SET status='canceled' WHERE id=?").run(ret.json?.return?.id || 'x');
const st2 = await call('GET','/api/state',{cookie});
console.log('  returns_today list', (st2.json.returns_today||[]).length, '| totals.returns.today', st2.json.totals?.returns?.today);
console.log('--- 5) report indexes exist');
console.log(' ', JSON.stringify(db.db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name IN ('idx_sales_created_at','idx_returns_created_at','idx_expenses_created_at','idx_sale_items_sale')").all().map(r=>r.name)));
