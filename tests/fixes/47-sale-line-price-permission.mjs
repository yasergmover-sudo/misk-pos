// tests/fixes/47-sale-line-price-permission.mjs
// Fix 47 — الكاشير مايغيرش سعر سطر الصنف؛ التركيبة معفية من فحص السعر.
import { freshDb, addProduct, addCashier, check, summary, q } from './h.mjs';
import { loginCookie } from '../lib.mjs';

const { db, call, cookie } = await freshDb('47');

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

const bodyAt = (price, productId) => ({
  items: [{
    type: 'item', product_id: productId, qty: 1, unit: 'base',
    price, discount: { mode: 'amount', value: 0 }
  }],
  discount: 0,
  payment_method: 'cash'
});

const beforeForbidden = salesCount();

const forbidden = await call('POST', '/api/sales', {
  cookie: cc, body: bodyAt(1, P)
});
check('الكاشير مايبيعش بسعر 1 (forbidden_price)',
  forbidden.status === 403 && forbidden.json?.error === 'forbidden_price',
  { status: forbidden.status, body: forbidden.json });

check('مفيش فاتورة اتخزنت بعد الرفض',
  salesCount() === beforeForbidden,
  { before: beforeForbidden, after: salesCount() });

const okPrice = await call('POST', '/api/sales', {
  cookie: cc, body: bodyAt(20, P)
});
check('الكاشير يبيع بسعر الصنف المسجّل 20', okPrice.status === 200,
  { status: okPrice.status, body: okPrice.json });

const managerPrice = await call('POST', '/api/sales', {
  cookie, body: bodyAt(1, P)
});
check('المدير يقدر يبيع بسعر 1', managerPrice.status === 200,
  { status: managerPrice.status, body: managerPrice.json });

const B = addProduct(db, {
  name: 'زجاجة', kind: 'bottle', unit: 'قطعة',
  stock_qty: 5, cost_per_unit: 10, sale_price: 0
});

const bottleSale = await call('POST', '/api/sales', {
  cookie: cc,
  body: {
    items: [{
      type: 'bottle', bottle_id: B, qty: 1, price: 300,
      oils: [], alcohol_g: 0, bag_qty: 0,
      discount: { mode: 'amount', value: 0 }
    }],
    discount: 0,
    payment_method: 'cash'
  }
});
check('سطر التركيبة معفى من فحص السعر للكاشير', bottleSale.status === 200,
  { status: bottleSale.status, body: bottleSale.json });

summary('Fix 47 — صلاحية سعر سطر البيع');
