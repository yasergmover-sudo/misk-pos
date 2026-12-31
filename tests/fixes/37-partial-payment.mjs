/* tests/fixes/37-partial-payment.mjs
   BRIEF 12 — الدفع الجزئي: كاش/بطاقة + مديونية العميل
   1) كاش كامل · 2) بطاقة كاملة · 3) جزئي بعميل · 4) جزئي بدون عميل · 5) حفظ مرتين
*/
import { freshDb, addProduct, addCustomer, check, summary, one, q } from './h.mjs';

const { db, call, cookie } = await freshDb('37');
const P = addProduct(db, { name: 'عود', stock_qty: 100, cost_per_unit: 50, sale_price: 150 });
const C = addCustomer(db, 'أحمد');

const items = (qty = 1) => [{ type: 'item', product_id: P, price: 150, qty, unit: 'base' }];
const balanceOf = (id) => Number(one(db, 'SELECT balance FROM customers WHERE id = ?', id)?.balance || 0);
const countSales = () => Number(one(db, 'SELECT COUNT(*) AS c FROM sales')?.c || 0);

/* 1) كاش كامل */
{
  const before = balanceOf(C);
  const salesBefore = countSales();
  const res = await call('POST', '/api/sales', {
    cookie,
    body: { payment_method: 'cash', paid: 150, items: items() }
  });
  const sale = res.json?.sale || {};
  const after = balanceOf(C);
  console.log('1) كاش كامل:', { total: sale.total, paid: sale.paid, remaining: sale.remaining, status: sale.payment_status, before, after });
  check('1a) status=200', res.status === 200, res.status);
  check('1b) payment_status=paid', sale.payment_status === 'paid', sale.payment_status);
  check('1c) remaining=0', Number(sale.remaining) === 0, sale.remaining);
  check('1d) رصيد العميل ما اتغيرش', after === before, { before, after });
  check('1e) فاتورة واحدة اتسجلت', countSales() === salesBefore + 1, countSales());
}

/* 2) بطاقة كاملة */
{
  const res = await call('POST', '/api/sales', {
    cookie,
    body: { payment_method: 'card', paid: 150, items: items() }
  });
  const sale = res.json?.sale || {};
  const row = one(db, 'SELECT payment_method, payment_status, remaining FROM sales WHERE id = ?', sale.id);
  console.log('2) بطاقة كاملة:', { total: sale.total, paid: sale.paid, row });
  check('2a) status=200', res.status === 200, res.status);
  check('2b) payment_status=paid', row?.payment_status === 'paid', row);
  check('2c) remaining=0', Number(row?.remaining) === 0, row);
  check('2d) payment_method=card في التخزين', row?.payment_method === 'card', row);
}

/* 3) جزئي بعميل */
{
  const before = balanceOf(C);
  const res = await call('POST', '/api/sales', {
    cookie,
    body: { payment_method: 'cash', paid: 100, customer_id: C, items: items() }
  });
  const sale = res.json?.sale || {};
  const after = balanceOf(C);
  const lastPay = one(db, 'SELECT amount, method FROM customer_payments WHERE customer_id = ? ORDER BY id DESC LIMIT 1', C);
  console.log('3) جزئي بعميل:', { total: sale.total, paid: sale.paid, remaining: sale.remaining, status: sale.payment_status, before, after, diff: after - before, lastPay });
  check('3a) status=200', res.status === 200, res.status);
  check('3b) payment_status=partial', sale.payment_status === 'partial', sale.payment_status);
  check('3c) remaining=50', Number(sale.remaining) === 50, sale.remaining);
  check('3d) رصيد العميل زاد 50', after - before === 50, { before, after });
  check('3e) customer_payments amount=100', Number(lastPay?.amount) === 100, lastPay);
  check('3f) customer_payments method=cash', lastPay?.method === 'cash', lastPay);
}

/* 4) جزئي بدون عميل */
{
  const salesBefore = countSales();
  const res = await call('POST', '/api/sales', {
    cookie,
    body: { payment_method: 'cash', paid: 100, items: items() }
  });
  const salesAfter = countSales();
  console.log('4) جزئي بدون عميل:', { status: res.status, error: res.json?.error, salesBefore, salesAfter });
  check('4a) status=400', res.status === 400, res.status);
  check('4b) error=customer_required', res.json?.error === 'customer_required', res.json);
  check('4c) مفيش فاتورة اتخزنت', salesAfter === salesBefore, { salesBefore, salesAfter });
}

/* 5) حفظ مرتين — مفيش خصم مزدوج */
{
  const before = balanceOf(C);
  const payload = { payment_method: 'cash', paid: 100, customer_id: C, items: items() };
  const r1 = await call('POST', '/api/sales', { cookie, body: payload });
  const after1 = balanceOf(C);
  const r2 = await call('POST', '/api/sales', { cookie, body: payload });
  const after2 = balanceOf(C);
  console.log('5) حفظ مرتين:', { first: r1.status, second: r2.status, before, after1, after2, diff1: after1 - before, diff2: after2 - after1 });
  check('5a) الأول status=200', r1.status === 200, r1.status);
  check('5b) بعد الأول +50', after1 - before === 50, after1 - before);
  check('5c) التاني status=200', r2.status === 200, r2.status);
  check('5d) بعد التاني +50 كمان', after2 - after1 === 50, after2 - after1);
}

summary('37-partial-payment');
