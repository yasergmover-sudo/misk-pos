// وردية بتحصّل فاتورة قديمة بتحويل: النقدية المتوقعة لازم تفضل زي ما هي.
// الفاتورة القديمة مش في SUM(paid) بتاع الوردية، فخصم التحويل كان بيطلّع
// فرق وهمي ويمنع الإقفال من غير ملاحظة.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
import { buildDatabase } from './migrate.mjs';

const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('../server/worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t36.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
buildDatabase(db.db);
const env = makeEnv(db);
const worker = (await import(W + '?t36=' + Date.now())).default;

let failures = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : ' — ' + detail}`);
  if (!ok) failures += 1;
}

async function call(m, p, { cookie, body } = {}) {
  const h = {};
  if (cookie) h.Cookie = cookie;
  let b;
  if (body !== undefined) { h['content-type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await worker.fetch(new Request('https://misk.test' + p, { method: m, headers: h, body: b }), env);
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, json: j, headers: r.headers };
}

const now = new Date().toISOString();
const roles = Object.fromEntries(db.db.prepare('SELECT id,name FROM roles').all().map(r => [r.name, r.id]));
const uid = db.db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get().id;
db.db.prepare("UPDATE users SET username='admin', password_hash=?, role='manager', active=1, must_change_password=0 WHERE id=?")
  .run(hashPassword('testpass1'), uid);
db.db.prepare('DELETE FROM user_roles WHERE user_id=?').run(uid);
db.db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?,?)').run(uid, roles.manager);

const lg = await call('POST', '/api/login', { body: { username: 'admin', password: 'testpass1' } });
const cookie = (lg.headers.get('set-cookie') || '').split(';')[0];

const pid = Number(db.db.prepare("INSERT INTO products (name,kind,unit,stock_qty,cost_per_unit,avg_cost,last_cost,sale_price,category,min_qty,pack_unit,pack_factor,pack_price,allow_pack_break,created_at,updated_at,active) VALUES ('عود','resale','قطعة',50,40,40,40,100,'عطور',0,'',0,0,0,?,?,1)").run(now, now).lastInsertRowid);
db.db.prepare("INSERT INTO customers (id,name,phone,balance,created_at,updated_at) VALUES (1,'عميل نقدي','',0,?,?)").run(now, now);

console.log('== وردية ١: فاتورة آجلة ١٠٠ وقفل على ٥٠٠');
const s1 = await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 500 } });
check('فتح وردية ١', s1.status === 200, s1.status);

const credit = await call('POST', '/api/sales', {
  cookie,
  body: {
    items: [{ type: 'item', product_id: pid, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }],
    payment_method: 'card',
    paid: 0,
    customer_id: 1
  }
});
check('فاتورة آجلة ١٠٠', credit.status === 200 || credit.status === 201, `${credit.status} ${JSON.stringify(credit.json).slice(0, 90)}`);
const saleId = credit.json?.sale?.id;
const row = db.db.prepare('SELECT total, paid, remaining, payment_method, tax_amount FROM sales WHERE id=?').get(saleId);
check('الفاتورة آجلة ومدفوعة ٠', row && Number(row.paid) === 0 && Number(row.remaining) === 100,
  JSON.stringify(row));

const shiftId = db.db.prepare("SELECT id FROM shifts WHERE status='open' ORDER BY id DESC LIMIT 1").get().id;
const close1 = await call('POST', `/api/shifts/${shiftId}/close`, { cookie, body: { counted_cash: 500 } });
check('قفل وردية ١ على ٥٠٠ من غير ملاحظة', close1.status === 200,
  `${close1.status} expected=${close1.json?.expected_cash ?? close1.json?.expected ?? '?'} diff=${close1.json?.difference ?? '?'} ${JSON.stringify(close1.json).slice(0, 90)}`);

console.log('\n== وردية ٢: تحصيل الـ١٠٠ تحويل');
const s2 = await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 500 } });
check('فتح وردية ٢', s2.status === 200, s2.status);
const pay = await call('POST', `/api/sales/${saleId}/pay`, { cookie, body: { amount: 100, method: 'transfer', note: 'تحصيل' } });
check('تحصيل ١٠٠ تحويل', pay.status === 200, `${pay.status} ${JSON.stringify(pay.json).slice(0, 90)}`);

const current = await call('GET', '/api/shifts/current', { cookie });
const expected = Number(current.json?.expected_cash ?? current.json?.cash?.expected_recalc);
console.log('   expected_cash من /api/shifts/current =', expected);
check('الدرج فيه ٥٠٠ لسه، والمتوقع ٥٠٠ (مش ٤٠٠)', expected === 500, `expected=${expected}`);

const close2 = await call('POST', `/api/shifts/${db.db.prepare("SELECT id FROM shifts WHERE status='open' ORDER BY id DESC LIMIT 1").get().id}/close`, { cookie, body: { counted_cash: 500 } });
check('قفل وردية ٢ على ٥٠٠ من غير ملاحظة', close2.status === 200,
  `${close2.status} expected=${close2.json?.expected_cash ?? close2.json?.expected ?? '?'} diff=${close2.json?.difference ?? '?'} err=${close2.json?.error || ''}`);

console.log('\n== نفس الحالة بس التحصيل على فاتورة كاش من نفس الوردية (لازم يتخصم)');
const s3 = await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 0 } });
check('فتح وردية ٣', s3.status === 200, s3.status);
const partial = await call('POST', '/api/sales', {
  cookie,
  body: {
    items: [{ type: 'item', product_id: pid, qty: 1, price: 200, discount: { mode: 'amount', value: 0 } }],
    payment_method: 'cash',
    paid: 100,
    customer_id: 1
  }
});
const partialSale = partial.json?.sale?.id;
const partialRow = partialSale ? db.db.prepare('SELECT total, paid, remaining, payment_method FROM sales WHERE id=?').get(partialSale) : null;
console.log('   فاتورة كاش مدفوعة جزء:', partial.status, JSON.stringify(partialRow));
if (partialRow && Number(partialRow.payment_method) !== 0 && Number(partialRow.remaining) > 0) {
  const top = await call('POST', `/api/sales/${partialSale}/pay`, { cookie, body: { amount: Number(partialRow.remaining), method: 'transfer' } });
  const cur3 = await call('GET', '/api/shifts/current', { cookie });
  const exp3 = Number(cur3.json?.expected_cash ?? cur3.json?.cash?.expected_recalc);
  check('تحويل بيكمّل فاتورة كاش جوه الوردية بيتخصم من الكاش',
    top.status === 200 && exp3 === Number(partialRow.paid),
    `paid_at_sale=${partialRow.paid} expected=${exp3}`);
} else {
  console.log('   (الفاتورة الكاش ما قبلتش دفع جزئي — الاختبار ده اتخطى)');
}

console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} t36 (${failures} فشل)`);
process.exit(failures === 0 ? 0 : 1);
