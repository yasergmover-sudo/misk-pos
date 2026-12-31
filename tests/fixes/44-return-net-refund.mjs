// 44 — المرتجع بيتحسب على صافي السطر (بعد خصم السطر ونصيبه من خصم الفاتورة)،
//      والـrefund = المدفوع فعلاً عن السطر، وطريقته من طريقة دفع الفاتورة.
import { freshDb, addProduct, check, summary, q, one } from './h.mjs';

const { db, call, cookie } = await freshDb('44');

// قرار المنتج (2026-12-31): المرتجع الكاش بيطلب وردية مفتوحة زي المصروف الكاش.
// وردية واحدة بـ200 بتغطي كل البلوكات، والبلوك ٣ بيتأكد إن الدرج ما اتأثرش بالكارت.
const shiftOpen = await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 200 } });
check('الوردية اتفتحت للاختبار', shiftOpen.status === 200, { status: shiftOpen.status });

function items(saleId) {
  return q(db, 'SELECT id, name, price, qty, line_discount, net_line_total FROM sale_items WHERE sale_id = ? ORDER BY id', saleId);
}
const r2 = v => Math.round(Number(v) * 100) / 100;

// ── ١) خصم سطر: عود ٢×١٠٠ بخصم ١٥ (=١٨٥) + مسك ١×٥٠ = ٢٣٥ → مرتجع العود = ١٨٥
{
  const A = addProduct(db, { name: 'عود', stock_qty: 50, cost_per_unit: 40, sale_price: 100 });
  const B = addProduct(db, { name: 'مسك', stock_qty: 50, cost_per_unit: 20, sale_price: 50 });
  const sale = (await call('POST', '/api/sales', { cookie, body: {
    items: [
      { type: 'item', product_id: A, price: 100, qty: 2, unit: 'base', discount: { mode: 'amount', value: 15 } },
      { type: 'item', product_id: B, price: 50, qty: 1, unit: 'base' }
    ], discount: 0, payment_method: 'cash' } })).json.sale;
  check('١ الفاتورة = ٢٣٥', r2(sale.total) === 235, { total: sale.total });
  const lineA = items(sale.id).find(i => i.name === 'عود');
  const ret = await call('POST', '/api/returns', { cookie, body: {
    sale_id: sale.id, reason: 'عيب', items: [{ sale_item_id: lineA.id, qty: 2 }] } });
  const r = ret.json.return;
  check('١ المرتجع = صافي السطر ١٨٥', r2(r.total) === 185, { total: r.total });
  check('١ الـrefund = ١٨٥', r2(r.refund.amount) === 185, r.refund);
  check('١ الطريقة كاش', r.refund.method === 'cash', r.refund);
  check('١ returns.total في القاعدة = ١٨٥', r2(one(db, 'SELECT total FROM returns WHERE id = ?', r.id).total) === 185);
}

// ── ٢) خصم عام على الفاتورة: ٣٠٠ − ٣٠ = ٢٧٠ → نصيب العود (٢٠٠/٣٠٠) = ٢٠ → ١٨٠
{
  const A = addProduct(db, { name: 'عود٢', stock_qty: 50, cost_per_unit: 40, sale_price: 100 });
  const B = addProduct(db, { name: 'مسك٢', stock_qty: 50, cost_per_unit: 20, sale_price: 100 });
  const sale = (await call('POST', '/api/sales', { cookie, body: {
    items: [
      { type: 'item', product_id: A, price: 100, qty: 2, unit: 'base' },
      { type: 'item', product_id: B, price: 100, qty: 1, unit: 'base' }
    ], discount: 30, payment_method: 'cash' } })).json.sale;
  check('٢ الفاتورة = ٢٧٠', r2(sale.total) === 270, { total: sale.total });
  const lineA = items(sale.id).find(i => i.name === 'عود٢');
  const ret = await call('POST', '/api/returns', { cookie, body: {
    sale_id: sale.id, reason: 'عيب', items: [{ sale_item_id: lineA.id, qty: 2 }] } });
  const r = ret.json.return;
  check('٢ المرتجع = ١٨٠ (نصيبه من الخصم العام)', r2(r.total) === 180, { total: r.total });
  check('٢ الـrefund = ١٨٠', r2(r.refund.amount) === 180, r.refund);
}

// ── ٣) فاتورة كارت: المرتجع كارت (غير نقدي) — صفر حركة كاش في الدرج
{
  const beforeCash = (await call('GET', '/api/shifts/current', { cookie })).json;
  const expectedBefore = beforeCash.expected_cash;
  const A = addProduct(db, { name: 'عود٣', stock_qty: 50, cost_per_unit: 40, sale_price: 100 });
  const sale = (await call('POST', '/api/sales', { cookie, body: {
    items: [{ type: 'item', product_id: A, price: 100, qty: 1, unit: 'base' }],
    discount: 0, payment_method: 'card' } })).json.sale;
  const lineA = items(sale.id)[0];
  const ret = await call('POST', '/api/returns', { cookie, body: {
    sale_id: sale.id, reason: 'عيب', items: [{ sale_item_id: lineA.id, qty: 1 }] } });
  const r = ret.json.return;
  check('٣ المرتجع اتحفظ', ret.status === 200 && !!r, { status: ret.status, body: ret.json?.error });
  check('٣ الـrefund غير نقدي (transfer)', r.refund.method === 'transfer', r.refund);
  check('٣ الـrefund = ١٠٠', r2(r.refund.amount) === 100, r.refund);
  const cur = (await call('GET', '/api/shifts/current', { cookie })).json;
  check('٣ الدرج ما اتأثرش بالكارت', r2(cur.expected_cash) === r2(expectedBefore), { before: expectedBefore, after: cur.expected_cash });
  check('٣ cash_refunds = ٠', r2(cur.cash_refunds ?? 0) === 0, { cash_refunds: cur.cash_refunds });
  await call('POST', `/api/shifts/${cur.shift.id}/close`, { cookie, body: { counted_cash: 200 } });
}

// ── ٤) مرتجع جزئي: ٣×١٠٠ = ٣٠٠ → رجّع ١ = ١٠٠
{
  const A = addProduct(db, { name: 'عود٤', stock_qty: 50, cost_per_unit: 40, sale_price: 100 });
  const sale = (await call('POST', '/api/sales', { cookie, body: {
    items: [{ type: 'item', product_id: A, price: 100, qty: 3, unit: 'base' }],
    discount: 0, payment_method: 'cash' } })).json.sale;
  const lineA = items(sale.id)[0];
  const ret = await call('POST', '/api/returns', { cookie, body: {
    sale_id: sale.id, reason: 'عيب', items: [{ sale_item_id: lineA.id, qty: 1 }] } });
  const r = ret.json.return;
  check('٤ مرتجع جزئي = ١٠٠', r2(r.total) === 100, { total: r.total });
  check('٤ الـrefund = ١٠٠', r2(r.refund.amount) === 100, r.refund);
  const again = await call('POST', '/api/returns', { cookie, body: {
    sale_id: sale.id, reason: 'عيب', items: [{ sale_item_id: lineA.id, qty: 3 }] } });
  check('٤ ما ينفعش ترجع أكتر من الباقي', again.status === 409, { status: again.status });
}

// ── ٥) خصم سطر + خصم عام مع بعض
{
  const A = addProduct(db, { name: 'عود٥', stock_qty: 50, cost_per_unit: 40, sale_price: 100 });
  const B = addProduct(db, { name: 'مسك٥', stock_qty: 50, cost_per_unit: 20, sale_price: 50 });
  const sale = (await call('POST', '/api/sales', { cookie, body: {
    items: [
      { type: 'item', product_id: A, price: 100, qty: 2, unit: 'base', discount: { mode: 'amount', value: 15 } },
      { type: 'item', product_id: B, price: 50, qty: 1, unit: 'base' }
    ], discount: 20, payment_method: 'cash' } })).json.sale;
  check('٥ الفاتورة = ٢١٥', r2(sale.total) === 215, { total: sale.total });
  const lineA = items(sale.id).find(i => i.name === 'عود٥');
  const ret = await call('POST', '/api/returns', { cookie, body: {
    sale_id: sale.id, reason: 'عيب', items: [{ sale_item_id: lineA.id, qty: 2 }] } });
  const r = ret.json.return;
  // 185 − (20 × 185/235 = 15.74) = 169.26
  check('٥ المرتجع = ١٦٩.٢٦', r2(r.total) === 169.26, { total: r.total });
  check('٥ الـrefund = ١٦٩.٢٦', r2(r.refund.amount) === 169.26, r.refund);
  check('٥ الـrefund ≤ المدفوع', r2(r.refund.amount) <= 215, r.refund);
}

// ── ٦) الهوية: مجموع المرتجعات ≤ إجمالي الفاتورة (رجّع كل حاجة)
{
  const A = addProduct(db, { name: 'عود٦', stock_qty: 50, cost_per_unit: 40, sale_price: 100 });
  const sale = (await call('POST', '/api/sales', { cookie, body: {
    items: [{ type: 'item', product_id: A, price: 100, qty: 2, unit: 'base', discount: { mode: 'percent', value: 10 } }],
    discount: 0, payment_method: 'cash' } })).json.sale;
  check('٦ الفاتورة = ١٨٠', r2(sale.total) === 180, { total: sale.total });
  const lineA = items(sale.id)[0];
  const r1 = (await call('POST', '/api/returns', { cookie, body: {
    sale_id: sale.id, reason: 'عيب', items: [{ sale_item_id: lineA.id, qty: 1 }] } })).json.return;
  const r2res = (await call('POST', '/api/returns', { cookie, body: {
    sale_id: sale.id, reason: 'عيب', items: [{ sale_item_id: lineA.id, qty: 1 }] } })).json.return;
  const sum = r2(r1.total + r2res.total);
  check('٦ مجموع المرتجعات = ١٨٠ بالظبط', sum === 180, { r1: r1.total, r2: r2res.total, sum });
  check('٦ مجموع المرتجعات ≤ إجمالي الفاتورة', sum <= 180, { sum });
  const refunds = one(db, 'SELECT COALESCE(SUM(amount),0) AS a FROM refunds WHERE sale_id = ?', sale.id);
  check('٦ مجموع الـrefunds = ١٨٠', r2(refunds.a) === 180, { refunds: refunds.a });
}

// ── ٧) GET /api/sales/:id بيرجع payment_method (شاشة الفاتورة بتعرضها)
{
  const A = addProduct(db, { name: 'عود٧', stock_qty: 20, cost_per_unit: 40, sale_price: 100 });
  const sale = (await call('POST', '/api/sales', { cookie, body: {
    items: [{ type: 'item', product_id: A, price: 100, qty: 1, unit: 'base' }],
    discount: 0, payment_method: 'card' } })).json.sale;
  const detail = await call('GET', `/api/sales/${sale.id}`, { cookie });
  check('٧ تفاصيل الفاتورة فيها طريقة الدفع', detail.json?.sale?.payment_method === 'card', { got: detail.json?.sale?.payment_method });
  check('٧ البند فيه net_line_total', detail.json?.items?.[0]?.net_line_total === 100, { got: detail.json?.items?.[0]?.net_line_total });
  check('٧ تفاصيل الفاتورة فيها رقم الفاتورة المخزّن', typeof detail.json?.sale?.invoice_no === 'number', { got: detail.json?.sale?.invoice_no });
  check('٧ تفاصيل الفاتورة فيها نوع الفاتورة', detail.json?.sale?.invoice_type === 'sale', { got: detail.json?.sale?.invoice_type });
}

summary('Fix 44 — return net refund');
