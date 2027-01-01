// 32 — فاتورة كاش لعميل مختار: العميل بيتخزن على الفاتورة، والمديونية متتحركش.
//   node tests/pending/32-cash-sale-customer.mjs [port] [dbPath]
import { DatabaseSync } from 'node:sqlite';
const PORT = Number(process.argv[2] || 8795);
const DB = process.argv[3] || process.env.MISK_DB || '/tmp/misk-dev.sqlite';
const base = `http://localhost:${PORT}`;
const out = [];
const check = (n, ok, d) => { out.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d !== undefined ? '  ' + JSON.stringify(d).slice(0, 220) : ''}`); };

const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin' }) });
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
const api = async (method, path, body) => {
  const r = await fetch(`${base}${path}`, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.json(); } catch { json = null; }
  return { status: r.status, json };
};

const state = await api('GET', '/api/state');
const product = (state.json?.products || []).find(p => p.kind === 'resale' && p.stock_qty >= 2);
let customer = (state.json?.customers || [])[0];
if (!customer) {
  const created = await api('POST', '/api/customers', { name: 'عميل كاش اختبار', phone: '01000000001' });
  customer = created.json?.customer || created.json;
}
check('فيه صنف وعميل', !!product && !!customer, { product: product?.id, customer: customer?.id });

const before = (await api('GET', `/api/customers/${customer.id}`)).json;
const balanceBefore = Number(before?.customer?.balance ?? before?.balance ?? 0);

// كاش + عميل مختار
const cash = await api('POST', '/api/sales', {
  items: [{ type: 'item', product_id: product.id, price: product.sale_price, qty: 1, unit: 'base' }],
  discount: 0,
  payment_method: 'cash',
  customer_id: customer.id
});
check('فاتورة الكاش اتحفظت', cash.status === 200 && !!cash.json?.sale, { status: cash.status, error: cash.json?.error });
const saleId = cash.json?.sale?.id;

const db = new DatabaseSync(DB);
const row = db.prepare('SELECT customer_id, paid, remaining, total FROM sales WHERE id = ?').get(saleId);
check('العميل متخزن على فاتورة الكاش', row && Number(row.customer_id) === Number(customer.id), row && { customer_id: row.customer_id });
check('الكاش مدفوع بالكامل', row && Number(row.remaining) === 0 && Number(row.paid) === Number(row.total), row && { paid: row.paid, remaining: row.remaining });

const after = (await api('GET', `/api/customers/${customer.id}`)).json;
const balanceAfter = Number(after?.customer?.balance ?? after?.balance ?? 0);
check('مديونية العميل متحركتش بالكاش', balanceAfter === balanceBefore, { before: balanceBefore, after: balanceAfter });

const list = (await api('GET', `/api/customers/${customer.id}`)).json;
const sales = list?.sales || list?.customer?.sales || [];
check('فاتورة الكاش ظاهرة في كشف العميل', sales.some(s => s.id === saleId), { count: sales.length });

// آجل: بيزوّد المديونية
const credit = await api('POST', '/api/sales', {
  items: [{ type: 'item', product_id: product.id, price: product.sale_price, qty: 1, unit: 'base' }],
  discount: 0,
  payment_method: 'cash',
  customer_id: customer.id,
  paid: 0
});
check('فاتورة آجل اتحفظت', credit.status === 200 && !!credit.json?.sale, { status: credit.status, error: credit.json?.error });
const afterCredit = (await api('GET', `/api/customers/${customer.id}`)).json;
const balanceCredit = Number(afterCredit?.customer?.balance ?? afterCredit?.balance ?? 0);
check('الآجل زوّد مديونية العميل', balanceCredit > balanceAfter, { before: balanceAfter, after: balanceCredit });
db.close();

console.log(`\nكاش لعميل: ${out.filter(Boolean).length}/${out.length}`);
console.log(out.every(Boolean) ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(0);
