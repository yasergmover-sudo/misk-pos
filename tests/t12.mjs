// Restore at shop scale: export a DB with 3000 sales, restore it into a fresh DB.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href
  : new URL('./worker.js', import.meta.url).href;
async function fresh(path) {
  const db = new D1(path); db.db.exec('PRAGMA foreign_keys = ON;');
  db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
  for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) { if (Number(f.slice(0,3))<=12) continue; try { db.db.exec(fs.readFileSync('server/migrations/'+f,'utf8')); } catch {} }
  return db;
}
function mkCall(worker, env) {
  return async (m,p,{body,cookie}={}) => { const h={}; if(cookie)h.Cookie=cookie; let b; if(body!==undefined){h['content-type']='application/json';b=JSON.stringify(body);} const r=await worker.fetch(new Request('https://misk.test'+p,{method:m,headers:h,body:b}),env); const t=await r.text(); let j; try{j=JSON.parse(t);}catch{j=t;} return {status:r.status,json:j,headers:r.headers}; };
}
async function setup(path, big) {
  try { fs.unlinkSync(path); } catch {}
  const db = await fresh(path);
  const env = makeEnv(db);
  const worker = (await import(W + '?t=' + Date.now())).default;
  const call = mkCall(worker, env);
  const now = new Date().toISOString();
  const uid = db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
  db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hashPassword('testpass1'), uid);
  const roles = Object.fromEntries(db.db.prepare(`SELECT id, name FROM roles`).all().map(r=>[r.name,r.id]));
  db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
  db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`).run(uid, roles.manager);
  const lg = await call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
  const cookie = (lg.headers.get('set-cookie')||'').split(';')[0];
  return { db, env, worker, call, cookie };
}
// build a big shop
const big = await setup('/tmp/misk-big.sqlite', true);
const { db: bdb, call: bcall, cookie: bcookie } = big;
const now = new Date().toISOString();
const pid = Number(bdb.db.prepare(`INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, avg_cost, sale_price, category, min_qty, pack_unit, pack_factor, pack_price, allow_pack_break, created_at, updated_at, active) VALUES ('عود','resale','قطعة',100000,40,40,100,'عطور',0,'',0,0,0,?,?,1)`).run(now, now).lastInsertRowid);
bdb.db.exec('BEGIN');
const insS = bdb.db.prepare(`INSERT INTO sales (id, created_at, total, subtotal, line_discount_total, cost, profit, discount, override, customer_id, paid, remaining, payment_method, invoice_type, invoice_no, tax_rate, tax_amount, shift_id, payment_status) VALUES (?, ?, 300, 300, 0, 120, 180, 0, 0, NULL, 300, 0, 'cash', 'sale', ?, 0, 0, NULL, 'paid')`);
const insI = bdb.db.prepare(`INSERT INTO sale_items (sale_id, product_id, type, name, qty, price, cost, line_total, discount_mode, discount_value, line_discount, net_line_total, unit_kind, factor, base_qty) VALUES (?, ?, 'item', 'عود', 3, 100, 40, 300, 'amount', 0, 0, 300, 'base', 1, 3)`);
for (let i = 0; i < 3000; i++) {
  const at = new Date(Date.now() - (i % 90) * 86400000).toISOString();
  insS.run('s' + i, at, 900 + i);
  insI.run('s' + i, pid);
}
bdb.db.exec('COMMIT');
const t0 = Date.now();
const exp = await bcall('GET','/api/backup/export',{cookie: bcookie});
console.log('export', exp.status, 'tables', Object.keys(exp.json.tables||{}).length, 'sales rows', exp.json.tables?.sales?.length, 'items', exp.json.tables?.sale_items?.length, 'bytes', JSON.stringify(exp.json).length, 'ms', Date.now()-t0);
// restore into a fresh DB
const freshShop = await setup('/tmp/misk-big2.sqlite', false);
const t1 = Date.now();
const res = await freshShop.call('POST','/api/backup/restore',{cookie: freshShop.cookie, body:{confirm:'استرجاع', data: exp.json}});
console.log('restore', res.status, JSON.stringify(res.json).slice(0,120), 'ms', Date.now()-t1);
console.log('restored counts', JSON.stringify(Object.fromEntries(['sales','sale_items','products','users','roles','user_roles'].map(t=>[t, freshShop.db.db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c]))));
const lg = await freshShop.call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
console.log('login on restored DB', lg.status);
const rep = await freshShop.call('GET','/api/reports?range=90',{cookie: (lg.headers.get('set-cookie')||'').split(';')[0]});
console.log('report on restored DB', rep.status, 'by_day.s', rep.json.by_day?.reduce((a,b)=>a+Number(b.s||0),0));
