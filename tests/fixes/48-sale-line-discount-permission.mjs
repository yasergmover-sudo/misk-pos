// tests/fixes/48-sale-line-discount-permission.mjs
// Fix 48 — الكاشير مايعملش خصم سطر (صنف أو تركيبة)؛ الخصم الكلي للفاتورة مش متأثر.
import { freshDb, addProduct, addCashier, check, summary, q, one } from './h.mjs';
import { loginCookie } from '../lib.mjs';

const { db, call, cookie } = await freshDb('48');

const P = addProduct(db, {
  name: 'عود', kind: 'resale', unit: 'قطعة',
  stock_qty: 10, cost_per_unit: 10, sale_price: 20
});

const cashier = addCashier(db);
const login = await call('POST', '/api/login', {
  body: { username: cashier.username, password: cashier.password }
});
const cc = loginCookie(cashier.username, cashier.password, login);
check('الكاشير سجل دخول', login.status === 200 && !!cc, { status: login.status });

const salesCount = () => Number(q(db, 'SELECT COUNT(*) AS n FROM sales')[0]?.n ?? 0);

const bodyWith = (lineDiscount, invoiceDiscount = 0) => ({
  items: [{
    type: 'item', product_id: P, qty: 1, unit: 'base',
    price: 20, discount: lineDiscount
  }],
  discount: invoiceDiscount,
  payment_method: 'cash'
});

const beforeRefused = salesCount();

const amountDiscount = await call('POST', '/api/sales', {
  cookie: cc, body: bodyWith({ mode: 'amount', value: 5 })
});
check('الكاشير مايعملش خصم سطر بالمبلغ (forbidden_discount)',
  amountDiscount.status === 403 && amountDiscount.json?.error === 'forbidden_discount',
  { status: amountDiscount.status, body: amountDiscount.json });

check('مفيش فاتورة اتخزنت بعد رفض الخصم',
  salesCount() === beforeRefused,
  { before: beforeRefused, after: salesCount() });

const percentDiscount = await call('POST', '/api/sales', {
  cookie: cc, body: bodyWith({ mode: 'percent', value: 10 })
});
check('الكاشير مايعملش خصم سطر بالنسبة (forbidden_discount)',
  percentDiscount.status === 403 && percentDiscount.json?.error === 'forbidden_discount',
  { status: percentDiscount.status, body: percentDiscount.json });

const noLineDiscount = await call('POST', '/api/sales', {
  cookie: cc, body: bodyWith({ mode: 'amount', value: 0 })
});
check('الكاشير يبيع من غير خصم سطر', noLineDiscount.status === 200,
  { status: noLineDiscount.status, body: noLineDiscount.json });

const managerDiscount = await call('POST', '/api/sales', {
  cookie, body: bodyWith({ mode: 'amount', value: 5 })
});
check('المدير يعمل خصم سطر', managerDiscount.status === 200,
  { status: managerDiscount.status, body: managerDiscount.json });

const lastLine = one(db,
  'SELECT line_discount FROM sale_items ORDER BY id DESC LIMIT 1');
check('الخصم اتسجل في sale_items',
  Number(lastLine?.line_discount) === 5,
  { line_discount: lastLine?.line_discount });

const invoiceDiscount = await call('POST', '/api/sales', {
  cookie: cc, body: bodyWith({ mode: 'amount', value: 0 }, 5)
});
check('الكاشير يقدر يعمل خصم كلي للفاتورة', invoiceDiscount.status === 200,
  { status: invoiceDiscount.status, body: invoiceDiscount.json });

summary('Fix 48 — صلاحية خصم سطر البيع');
