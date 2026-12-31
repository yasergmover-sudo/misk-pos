// 46 — المرتجع الكاش بيطلب وردية مفتوحة (زي المصروف الكاش)؛ مرتجع الكارت/التحويل لأ.
import { freshDb, addProduct, check, summary, q } from './h.mjs';

const { db, call, cookie } = await freshDb('46');

const lineOf = saleId => q(db, 'SELECT id FROM sale_items WHERE sale_id = ?', saleId)[0];

const A = addProduct(db, { name: 'عود', stock_qty: 50, cost_per_unit: 40, sale_price: 100 });

// ١) مرتجع كاش من غير وردية → مرفوض
const cashSale = (await call('POST', '/api/sales', { cookie, body: {
  items: [{ type: 'item', product_id: A, price: 100, qty: 2, unit: 'base' }],
  discount: 0, payment_method: 'cash' } })).json.sale;
const noShift = await call('POST', '/api/returns', { cookie, body: {
  sale_id: cashSale.id, reason: 'عيب', items: [{ sale_item_id: lineOf(cashSale.id).id, qty: 1 }] } });
check('مرتجع كاش من غير وردية مرفوض', noShift.status === 409 && noShift.json?.error === 'no_open_shift',
  { status: noShift.status, body: noShift.json });
check('مفيش مرتجع اتسجل', q(db, 'SELECT id FROM returns').length === 0);

// ٢) مرتجع كارت من غير وردية → مقبول
const cardSale = (await call('POST', '/api/sales', { cookie, body: {
  items: [{ type: 'item', product_id: A, price: 100, qty: 1, unit: 'base' }],
  discount: 0, payment_method: 'card' } })).json.sale;
const cardRet = await call('POST', '/api/returns', { cookie, body: {
  sale_id: cardSale.id, reason: 'عيب', items: [{ sale_item_id: lineOf(cardSale.id).id, qty: 1 }] } });
check('مرتجع كارت من غير وردية مقبول', cardRet.status === 200, { status: cardRet.status, body: cardRet.json?.error });
check('طريقة الرد transfer', cardRet.json?.return?.refund?.method === 'transfer', cardRet.json?.return?.refund);

// ٣) بعد فتح وردية → مرتجع الكاش مقبول
const open = await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 100 } });
check('الوردية اتفتحت', open.status === 200, { status: open.status });
const cashRet = await call('POST', '/api/returns', { cookie, body: {
  sale_id: cashSale.id, reason: 'عيب', items: [{ sale_item_id: lineOf(cashSale.id).id, qty: 1 }] } });
check('مرتجع كاش بعد فتح وردية مقبول', cashRet.status === 200, { status: cashRet.status, body: cashRet.json?.error });
check('الرد كاش', cashRet.json?.return?.refund?.method === 'cash', cashRet.json?.return?.refund);

// ٤) المرتجع الكاش بينزل من الدرج: وردية 100 + بيع كاش 100 − مرتجع 100 = 100
const sale2 = (await call('POST', '/api/sales', { cookie, body: {
  items: [{ type: 'item', product_id: A, price: 100, qty: 1, unit: 'base' }],
  discount: 0, payment_method: 'cash' } })).json.sale;
const before = (await call('GET', '/api/shifts/current', { cookie })).json.expected_cash;
await call('POST', '/api/returns', { cookie, body: {
  sale_id: sale2.id, reason: 'عيب', items: [{ sale_item_id: lineOf(sale2.id).id, qty: 1 }] } });
const after = (await call('GET', '/api/shifts/current', { cookie })).json.expected_cash;
check('المرتجع الكاش نزل من الدرج', Number(before) - Number(after) === 100, { before, after });

summary('Fix 46 — return needs shift');
