// A19 — a sale must store how it was paid and what kind of invoice it is.
// Before this fix createSale's INSERT carried neither column, so every sale took the
// defaults cash/sale: a card sale was recorded as cash, which moves the drawer, and
// every report that splits the day by method was wrong for every card invoice.
import { freshDb, addProduct, check, summary, one } from './h.mjs';

const { db, call, cookie } = await freshDb('20');

const P = addProduct(db, {
  name: 'مسك أبيض', kind: 'resale', unit: 'قطعة',
  stock_qty: 10, cost_per_unit: 100, sale_price: 250
});

function body(extra = {}) {
  return {
    items: [{ type: 'item', product_id: P, price: 250, qty: 1, unit_kind: 'base', cost: 100 }],
    discount: 0,
    ...extra
  };
}

const cash = await call('POST', '/api/sales', { cookie, body: body({ payment_method: 'cash' }) });
check('a cash sale is accepted', cash.status === 200, { status: cash.status, body: cash.json });
const cashRow = cash.json?.sale?.id
  ? one(db, 'SELECT payment_method, invoice_type FROM sales WHERE id = ?', cash.json.sale.id)
  : null;
check('a cash sale stores cash', cashRow?.payment_method === 'cash', cashRow);
check('a sale stores invoice_type sale', cashRow?.invoice_type === 'sale', cashRow);

const card = await call('POST', '/api/sales', { cookie, body: body({ payment_method: 'card' }) });
check('a card sale is accepted', card.status === 200, { status: card.status, body: card.json });
const cardRow = card.json?.sale?.id
  ? one(db, 'SELECT payment_method FROM sales WHERE id = ?', card.json.sale.id)
  : null;
check('a card sale stores card', cardRow?.payment_method === 'card', cardRow);

const absent = await call('POST', '/api/sales', { cookie, body: body() });
check('a sale without a method still works', absent.status === 200, { status: absent.status });
const absentRow = absent.json?.sale?.id
  ? one(db, 'SELECT payment_method FROM sales WHERE id = ?', absent.json.sale.id)
  : null;
check('an absent method falls back to cash', absentRow?.payment_method === 'cash', absentRow);

const bogus = await call('POST', '/api/sales', {
  cookie, body: body({ payment_method: 'credit' })
});
check('an unknown method is refused', bogus.status === 400 && bogus.json?.error === 'invalid_payment_method',
  { status: bogus.status, body: bogus.json });

const asReturn = await call('POST', '/api/sales', {
  cookie, body: body({ invoice_type: 'return' })
});
check('a return cannot be created through the sale route',
  asReturn.status === 400 && asReturn.json?.error === 'invalid_invoice_type',
  { status: asReturn.status, body: asReturn.json });

summary('A19 — sale payment method and invoice type');
