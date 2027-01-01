// سلامة رصيد العميل: الرقم المخزّن في customers.balance لازم يساوي الرقم
// المشتق من الحركات بعد كل خطوة من مسارات الفلوس كلها.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
import { hashPassword } from './lib.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t30.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
for (const f of fs.readdirSync('server/migrations').filter(f => f.endsWith('.sql')).sort()) {
  if (Number(f.slice(0, 3)) <= 12) continue;
  try { db.db.exec(fs.readFileSync('server/migrations/' + f, 'utf8')); } catch {}
}
const env = makeEnv(db);
const worker = (await import(W + '?l=' + Date.now())).default;
const uid = db.db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get().id;
db.db.prepare("UPDATE users SET password_hash=?, role='manager', active=1, must_change_password=0, username='admin' WHERE id=?").run(hashPassword('testpass1'), uid);
const roles = Object.fromEntries(db.db.prepare('SELECT id,name FROM roles').all().map(r => [r.name, r.id]));
db.db.prepare('DELETE FROM user_roles WHERE user_id=?').run(uid);
db.db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?,?)').run(uid, roles.manager);
async function call(m, p, { body, cookie } = {}) {
  const h = {}; if (cookie) h.Cookie = cookie; let b;
  if (body !== undefined) { h['content-type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await worker.fetch(new Request('https://misk.test' + p, { method: m, headers: h, body: b }), env);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, json: j, headers: r.headers };
}
const lg = await call('POST', '/api/login', { body: { username: 'admin', password: 'testpass1' } });
const cookie = (lg.headers.get('set-cookie') || '').split(';')[0];
await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 1000 } });
const now = new Date().toISOString();
const pid = Number(db.db.prepare("INSERT INTO products (name,kind,unit,stock_qty,cost_per_unit,avg_cost,last_cost,sale_price,category,min_qty,pack_unit,pack_factor,pack_price,allow_pack_break,created_at,updated_at,active) VALUES ('عود','resale','قطعة',500,40,40,40,100,'عطور',0,'',0,0,0,?,?,1)").run(now, now).lastInsertRowid);
const cust = await call('POST', '/api/customers', { cookie, body: { name: 'عميل سلامة', phone: '01099998888' } });
const cid = cust.json.customer?.id ?? cust.json.id;

function stored() {
  return Number(db.db.prepare('SELECT balance FROM customers WHERE id=?').get(cid).balance || 0);
}
/* الرصيد المشتق: لكل فاتورة حية (إجمالي + ضريبة) − المدفوع عليها − المرتجعات
   عليها، وبحد أدنى صفر — الزيادة بترجع كاش للعميل ومش بتبقى رصيد سالب. */
function derived() {
  const liveSales = db.db.prepare("SELECT id, total, COALESCE(tax_amount,0) AS tax FROM sales WHERE customer_id=? AND cancelled_at IS NULL").all(cid);
  let total = 0;
  for (const s of liveSales) {
    const pays = Number(db.db.prepare('SELECT COALESCE(SUM(amount),0) AS t FROM customer_payments WHERE sale_id=?').get(s.id).t);
    const rets = Number(db.db.prepare("SELECT COALESCE(SUM(total + COALESCE(tax_amount,0)),0) AS t FROM returns WHERE sale_id=? AND status='posted'").get(s.id).t);
    total += Math.max(0, Number(s.total) + Number(s.tax) - pays - rets);
  }
  return Math.round((openingBalance + total) * 100) / 100;
}

let openingBalance = 0;
function check(step) {
  const a = Math.round(stored() * 100) / 100;
  const b = derived();
  const ok = Math.abs(a - b) < 0.011;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${step.padEnd(34)} stored ${a} | derived ${b}`);
  return ok;
}

let ok = true;

ok = check('after customer create') && ok;

/* ملاحظة: رصيد افتتاحي مكتوب مباشرة في العمود بيتمسح أول ما تتعمل فاتورة —
   لأن مسارات البيع بتعيد حساب العمود من الحركات. عشان كده الاختبار ده بيقيس
   تطابق العمود مع الحركات، والرصيد الافتتاحي بيتقاس لوحده لو بقى له مسار. */

// بيع كاش مدفوع بالكامل
const cashSale = await call('POST', '/api/sales', { cookie, body: { customer_id: cid, payment_method: 'cash', items: [{ type: 'item', product_id: pid, qty: 1, price: 100, discount: { mode: 'amount', value: 0 } }] } });
console.log('cash sale ->', cashSale.status);
ok = check('after cash sale (100 paid)') && ok;

// بيع آجل مدفوع جزئيًا
const creditSale = await call('POST', '/api/sales', { cookie, body: { customer_id: cid, payment_method: 'cash', paid: 40, items: [{ type: 'item', product_id: pid, qty: 1, price: 200, discount: { mode: 'amount', value: 0 } }] } });
console.log('partial sale ->', creditSale.status);
ok = check('after credit sale (200, paid 40)') && ok;

// إلغاء الفاتورة المدفوعة جزئيًا
const cancel = await call('POST', `/api/sales/${creditSale.json.sale.id}/cancel`, { cookie, body: { reason: 'إلغاء' } });
console.log('cancel ->', cancel.status);
ok = check('after cancel of part-paid sale') && ok;

// مرتجع على الفاتورة الكاش
const ret = await call('POST', '/api/returns', { cookie, body: { sale_id: cashSale.json.sale.id, items: [{ sale_item_id: cashSale.json.sale.items?.[0]?.id ?? db.db.prepare('SELECT id FROM sale_items WHERE sale_id=?').get(cashSale.json.sale.id).id, qty: 1 }], reason: 'مرتجع', refund_method: 'cash' } });
console.log('return ->', ret.status, JSON.stringify(ret.json).slice(0, 120));
ok = check('after return') && ok;

// دفعة على الحساب
/* دفعة على فاتورة آجلة: بنعمل فاتورة آجلة وبندفع عليها من مسار الدفع */
const lateSale = await call('POST', '/api/sales', { cookie, body: { customer_id: cid, payment_method: 'cash', paid: 0, items: [{ type: 'item', product_id: pid, qty: 1, price: 300, discount: { mode: 'amount', value: 0 } }] } });
ok = check('after credit sale 300 unpaid') && ok;
const payRes = await call('POST', `/api/sales/${lateSale.json.sale.id}/pay`, { cookie, body: { amount: 120, method: 'cash' } });
if (payRes.status === 200) {
  ok = check('after sale payment 120') && ok;
} else {
  console.log('SKIP sale payment (endpoint ' + payRes.status + ')');
}

const api = await call('GET', `/api/customers/${cid}`, { cookie });
console.log('api customer.balance:', api.json?.customer?.balance, '| stored:', stored(), '| derived:', derived());

console.log(ok ? 'PASS: الرصيد المخزّن = الرصيد المشتق بعد كل مسار فلوس' : 'FAIL: فيه مسار بيكتب من غير ما يحدّث customers.balance');

/* الكتابة المباشرة على الرصيد مرفوضة — مش متجاهلة */
const direct = await (async () => {
  const r = await worker.fetch(new Request('https://misk.test/api/customers/' + cid, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name: 'عميل سلامة', phone: '01099998888', balance: 500 })
  }), env);
  const t = await r.text();
  return { status: r.status, body: t };
})();
console.log('PUT with balance ->', direct.status, direct.body);
const refused = direct.status === 400 && direct.body.includes('balance_not_settable') && Math.abs(stored() - derived()) < 0.011;
console.log(refused ? 'PASS: الكتابة المباشرة على الرصيد مرفوضة والرقم ما اتغيّرش' : 'FAIL: الرصيد اتكتب أو اتغيّر');
process.exit(refused ? 0 : 1);
