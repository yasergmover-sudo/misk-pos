// Backup export / restore: completeness, the pre-restore snapshot, and hostile input.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
import { buildDatabase } from './migrate.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href
  : new URL('../server/worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t11.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath); db.db.exec('PRAGMA foreign_keys = ON;');
buildDatabase(db.db);
const env = makeEnv(db); const worker = (await import(W + '?s=' + Date.now())).default;
async function call(m,p,{body,cookie}={}){const h={};if(cookie)h.Cookie=cookie;let b;if(body!==undefined){h['content-type']='application/json';b=JSON.stringify(body);}const r=await worker.fetch(new Request('https://misk.test'+p,{method:m,headers:h,body:b}),env);const t=await r.text();let j;try{j=JSON.parse(t);}catch{j=t;}return{status:r.status,json:j,headers:r.headers};}
const now = new Date().toISOString();
const uid = db.db.prepare(`SELECT id FROM users ORDER BY id LIMIT 1`).get().id;
db.db.prepare(`UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?`).run(hashPassword('testpass1'), uid);
const roles = Object.fromEntries(db.db.prepare(`SELECT id, name FROM roles`).all().map(r=>[r.name,r.id]));
db.db.prepare(`DELETE FROM user_roles WHERE user_id=?`).run(uid);
db.db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`).run(uid, roles.manager);
const lg = await call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
const cookie = (lg.headers.get('set-cookie')||'').split(';')[0];
await call('POST','/api/shifts/open',{cookie,body:{opening_float:1000}});
const pid = Number(db.db.prepare(`INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, avg_cost, sale_price, category, min_qty, pack_unit, pack_factor, pack_price, allow_pack_break, created_at, updated_at, active) VALUES ('عود','resale','قطعة',100,40,40,100,'عطور',0,'',0,0,0,?,?,1)`).run(now, now).lastInsertRowid);
const cust = Number(db.db.prepare(`INSERT INTO customers (name, phone, balance, created_at, updated_at) VALUES ('عميل','0155',0,?,?)`).run(now, now).lastInsertRowid);
await call('POST','/api/sales',{cookie,body:{items:[{type:'item',product_id:pid,qty:2,price:100,discount:{mode:'amount',value:0}}],payment_method:'cash',paid:200}});
await call('POST','/api/expenses',{cookie,body:{category:'كهربا',amount:30,payment_method:'cash'}});

const counts = () => Object.fromEntries(['sales','sale_items','products','customers','expenses','users','shifts','drawer_movements','settings','audit_log'].map(t => [t, db.db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c]));
const beforeCounts = counts();
console.log('before', JSON.stringify(beforeCounts));
const exp = await call('GET','/api/backup/export',{cookie});
console.log('export', exp.status, 'tables', Object.keys(exp.json.tables||{}).length, '| has users?', Array.isArray(exp.json.tables?.users), '| password_hash in users?', JSON.stringify(exp.json.tables?.users?.[0]||{}).includes('password_hash'));
console.log('  users row keys', Object.keys(exp.json.tables?.users?.[0]||{}).join(','));
console.log('  settings keys', (exp.json.tables?.settings||[]).map(r=>r.key).join(','));

// wipe some data then restore
db.db.prepare('DELETE FROM sale_items').run();
db.db.prepare('DELETE FROM sales').run();
db.db.prepare('DELETE FROM expenses').run();
console.log('after wipe', JSON.stringify(counts()));
const res = await call('POST','/api/backup/restore',{cookie,body:{confirm:'استرجاع',data:exp.json}});
console.log('restore', res.status, JSON.stringify(res.json).slice(0,120));
console.log('after restore', JSON.stringify(counts()));
const lg2 = await call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
console.log('login after restore', lg2.status, '(401 means the password was lost)');
const snap = db.db.prepare('SELECT payload FROM backup_snapshots ORDER BY at DESC LIMIT 1').get();
const payload = JSON.parse(snap.payload);
console.log('pre-restore snapshot keys', Object.keys(payload).join(','), '| products', payload.products?.length, '| has sales?', 'sales' in payload);

// hostile column name
const hostile = { format: 'misk-backup', version: 2, tables: { products: [ { id: 999, name: 'x', 'kind) VALUES (1); DROP TABLE users; --': 1 } ] } };
const h1 = await call('POST','/api/backup/restore',{cookie,body:{confirm:'استرجاع',data:hostile}});
console.log('\nhostile column name ->', h1.status, JSON.stringify(h1.json).slice(0,160));
console.log('  users table still exists?', db.db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name='users'").get().c === 1);
// hostile: password_hash supplied by the file
const hash2 = hashPassword('attacker123');
const h2 = await call('POST','/api/backup/restore',{cookie,body:{confirm:'استرجاع',data:{format:'misk-backup',version:2,tables:{users:[{id:1,username:'admin',password_hash:hash2,role:'manager',active:1,created_at:now}]}}}});
console.log('file-supplied password_hash ->', h2.status, JSON.stringify(h2.json).slice(0,120));
const lg3 = await call('POST','/api/login',{body:{username:'admin',password:'attacker123'}});
console.log('  login with the file-supplied password ->', lg3.status);
const lg4 = await call('POST','/api/login',{body:{username:'admin',password:'testpass1'}});
console.log('  login with the original password ->', lg4.status);

/* ===== تأكيدات: السكربت كان بيطبع الأرقام ويخرج بصفر مهما حصل ===== */
let failures = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : ' — ' + detail}`);
  if (!ok) failures += 1;
}
console.log('\n--- تأكيدات');
check('export 200 وفيه جداول', exp.status === 200 && Object.keys(exp.json.tables || {}).length > 0, exp.status);
check('النسخة مش فيها password_hash', !JSON.stringify(exp.json.tables?.users?.[0] || {}).includes('password_hash'));
check('الاسترجاع نجح', res.status === 200, res.status);
const dataCounts = c => { const copy = { ...c }; delete copy.audit_log; return JSON.stringify(copy); };
check('كل عدادات البيانات رجعت زي ما كانت (سجل المراجعة بيكبر بالاسترجاع نفسه)',
  dataCounts(counts()) === dataCounts(beforeCounts),
  `${dataCounts(beforeCounts)} -> ${dataCounts(counts())}`);
check('سجل المراجعة ما نقصش', Number(counts().audit_log) >= Number(beforeCounts.audit_log),
  `${beforeCounts.audit_log} -> ${counts().audit_log}`);
check('الباسورد فضل شغال بعد الاسترجاع', lg2.status === 200, lg2.status);
check('نسخة الأمان قبل الاسترجاع موجودة', !!snap, snap ? 'yes' : 'no');
check('اسم عمود خبيث اترفض', h1.status === 400, `${h1.status} ${JSON.stringify(h1.json).slice(0, 80)}`);
check('جدول users لسه موجود', db.db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name='users'").get().c === 1);
check('باسورد جاي من الملف مش بيتقبل', lg3.status === 401, lg3.status);
check('الباسورد الأصلي لسه شغال', lg4.status === 200, lg4.status);
console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} t11 (${failures} فشل)`);
process.exit(failures === 0 ? 0 : 1);
