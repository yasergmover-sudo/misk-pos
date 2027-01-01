// 31 — خلطة العميل المحفوظة (025): حفظ، قائمة، مسح، الصلاحية من الرتبة، والخصم على السيرفر.
//   node tests/pending/31-saved-blends.mjs [port] [dbPath]
import { DatabaseSync } from 'node:sqlite';
const PORT = Number(process.argv[2] || 8795);
const DB = process.argv[3] || process.env.MISK_DB || '/tmp/misk-dev.sqlite';
const base = `http://localhost:${PORT}`;
const out = [];
const check = (n, ok, d) => { out.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d !== undefined ? '  ' + JSON.stringify(d).slice(0, 240) : ''}`); };

async function login(user, pass) {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: user, password: pass }) });
  return { status: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
const api = async (method, path, cookie, body) => {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  let json = null;
  try { json = await r.json(); } catch { json = null; }
  return { status: r.status, json };
};

const admin = await login('admin', 'admin');
check('دخول المدير', admin.status === 200 && !!admin.cookie, { status: admin.status });

const state = await api('GET', '/api/state', admin.cookie);
let customer = (state.json?.customers || [])[0];
if (!customer) {
  const created = await api('POST', '/api/customers', admin.cookie, { name: 'عميل اختبار الخلطة', phone: '01000000000' });
  customer = created.json?.customer || created.json;
}
const bottle = (state.json?.products || []).find(p => p.kind === 'bottle' && p.stock_qty >= 2);
const oil = (state.json?.products || []).find(p => p.kind === 'oil' && p.stock_qty >= 20);
check('فيه عميل وفيه زجاجة وزيت', !!customer && !!bottle && !!oil, { customer: customer?.id, bottle: bottle?.id, oil: oil?.id });

const blendBody = {
  customer_id: customer?.id,
  name: 'خلطة الاختبار',
  bottle_id: bottle?.id,
  oils: [{ product_id: oil?.id, grams: 10 }],
  alcohol_id: null,
  alcohol_g: 0,
  bag_id: null,
  bag_qty: 0,
  sale_price: 250
};

const saved = await api('POST', '/api/blends', admin.cookie, blendBody);
check('المدير بيحفظ تركيبة', saved.status === 200 || saved.status === 201, { status: saved.status, error: saved.json?.error });
const blendId = saved.json?.blend?.id ?? saved.json?.id ?? null;
check('التركيبة رجعت بمعرّف', !!blendId, { blendId });

const list = await api('GET', `/api/customers/${customer?.id}/blends`, admin.cookie);
const found = (list.json?.blends || []).find(b => b.id === blendId);
check('تركيبة العميل بتظهر في القائمة', !!found, { count: (list.json?.blends || []).length });
check('المكونات اتحفظت زي ما هي', !!found && Array.isArray(found.oils) && Number(found.oils[0]?.grams) === 10, found && found.oils);

// الكاشير: ممنوع افتراضيًا
const db = new DatabaseSync(DB);
const cashierLogin = await login('cashier1', 'admin');
check('دخول الكاشير', cashierLogin.status === 200 && !!cashierLogin.cookie, { status: cashierLogin.status });
const denied = await api('POST', '/api/blends', cashierLogin.cookie, { ...blendBody, name: 'محاولة كاشير' });
check('الكاشير ممنوع من الحفظ افتراضيًا', denied.status === 403, { status: denied.status });
const deniedDelete = await api('DELETE', `/api/blends/${blendId}`, cashierLogin.cookie);
check('الكاشير ممنوع من المسح افتراضيًا', deniedDelete.status === 403, { status: deniedDelete.status });

// المدير بيفعّل الصلاحية للكاشير من الرتبة
db.prepare("UPDATE role_grants SET allowed = 1 WHERE permission = 'blends.manage' AND role_id = (SELECT id FROM roles WHERE name = 'cashier')").run();
const allowed = await api('POST', '/api/blends', cashierLogin.cookie, { ...blendBody, name: 'تركيبة الكاشير' });
check('الكاشير بيحفظ بعد ما الصلاحية اشتغلت لرتبته', allowed.status === 200 || allowed.status === 201, { status: allowed.status, error: allowed.json?.error });
db.prepare("UPDATE role_grants SET allowed = 0 WHERE permission = 'blends.manage' AND role_id = (SELECT id FROM roles WHERE name = 'cashier')").run();

// البيع بتركيبة: السيرفر بيخصم المكونات
const before = new DatabaseSync(DB);
const stockBefore = before.prepare('SELECT id, stock_qty FROM products WHERE id IN (?, ?)').all(bottle?.id, oil?.id);
before.close();
const sale = await api('POST', '/api/sales', admin.cookie, {
  items: [{ type: 'bottle', bottle_id: bottle?.id, oils: [{ product_id: oil?.id, grams: 10 }], alcohol_g: 0, bag_qty: 0, price: 250, qty: 1 }],
  discount: 0,
  payment_method: 'cash'
});
check('فاتورة التركيبة اتحفظت', sale.status === 200 && !!sale.json?.sale, { status: sale.status, error: sale.json?.error });
const after = new DatabaseSync(DB);
const stockAfter = after.prepare('SELECT id, stock_qty FROM products WHERE id IN (?, ?)').all(bottle?.id, oil?.id);
after.close();
const b0 = Number(stockBefore.find(r => r.id === bottle?.id)?.stock_qty);
const b1 = Number(stockAfter.find(r => r.id === bottle?.id)?.stock_qty);
const o0 = Number(stockBefore.find(r => r.id === oil?.id)?.stock_qty);
const o1 = Number(stockAfter.find(r => r.id === oil?.id)?.stock_qty);
check('الزجاجة اتخصمت من المخزون', b1 === b0 - 1, { before: b0, after: b1 });
check('الزيت اتخصم بالجرامات', o1 === o0 - 10, { before: o0, after: o1 });

const del = await api('DELETE', `/api/blends/${blendId}`, admin.cookie);
check('المدير بيمسح التركيبة', del.status === 200 || del.status === 204, { status: del.status });
const list2 = await api('GET', `/api/customers/${customer?.id}/blends`, admin.cookie);
check('التركيبة اتشالت من القائمة', !(list2.json?.blends || []).some(b => b.id === blendId), { count: (list2.json?.blends || []).length });
db.close();

console.log(`\nالخلطة المحفوظة: ${out.filter(Boolean).length}/${out.length}`);
console.log(out.every(Boolean) ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(0);
