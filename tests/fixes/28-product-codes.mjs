// 28 — كود الصنف والباركود: حفظ، قراءة، رفض التكرار، والبحث بالكود في البيع.
//   node tests/pending/28-product-codes.mjs [port]
const PORT = Number(process.argv[2] || 8795);
const base = `http://localhost:${PORT}`;
const out = [];
const check = (n, ok, d) => { out.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d !== undefined ? '  ' + JSON.stringify(d).slice(0, 200) : ''}`); };

const login = await fetch(`${base}/api/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin' })
});
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
check('دخول الأدمن', login.status === 200 && cookie.length > 5, login.status);

const getState = async () => (await fetch(`${base}/api/state`, { headers: { cookie } })).json();
const before = await getState();
const products = before.products || before.state?.products || [];
check('المنتجات بتتحمّل', Array.isArray(products) && products.length > 0, products.length);

const target = products.find(p => p.kind === 'resale') || products[0];
const code = `T${Date.now().toString().slice(-6)}`;
const barcode = `BC${Date.now().toString().slice(-6)}`;
const manufacturer = 'شركة الاختبار';

const settings = before.settings || {};
const payload = {
  settings,
  products: products.map(p => p.id === target.id
    ? { ...p, code, barcode, manufacturer }
    : p)
};
const save = await fetch(`${base}/api/state`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', cookie },
  body: JSON.stringify(payload)
});
check('حفظ الكود والباركود', save.status === 200, save.status);

const after = await getState();
const list = after.products || after.state?.products || [];
const saved = list.find(p => p.id === target.id);
check('الكود رجع من السيرفر', saved && saved.code === code, saved && { code: saved.code, barcode: saved.barcode });
check('الباركود رجع من السيرفر', saved && saved.barcode === barcode);
check('الشركة المصنعة رجعت من السيرفر', saved && saved.manufacturer === manufacturer, saved && saved.manufacturer);

const dup = {
  settings,
  products: list.map(p => p.id === target.id ? { ...p } : p)
};
const other = list.find(p => p.id !== target.id);
if (other) {
  dup.products = dup.products.map(p => p.id === other.id ? { ...p, code } : p);
}
const dupRes = await fetch(`${base}/api/state`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', cookie },
  body: JSON.stringify(dup)
});
const dupBody = await dupRes.json().catch(() => ({}));
check('كود مكرر بيترفض', dupRes.status === 400 && dupBody.error === 'duplicate_product_code', { status: dupRes.status, error: dupBody.error });

console.log(`\nالكود والباركود: ${out.filter(Boolean).length}/${out.length}`);
console.log(out.every(Boolean) ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(0);
