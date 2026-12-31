// تحصيل آجل كاش لازم يدخل الدرج: يزود النقدية المتوقعة و«الصافي النقدي» بنفس المقدار.
// الفلوس اللي العميل دفعها كاش بتبقى في الدرج، فالكاشير لازم يلاقيها في العدّ.
import { freshDb, addProduct, addCustomer, check, summary, q, one } from './h.mjs';

const { db, call, cookie } = await freshDb('41');

const P = addProduct(db, { name: 'مسك', stock_qty: 50, cost_per_unit: 10, sale_price: 100 });
const customer = addCustomer(db, 'عميل آجل');

const open = await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 100 } });
check('shift opened with 100', open.status === 200, { status: open.status, body: open.json?.error });

// فاتورة آجل 100 للعميل
const credit = await call('POST', '/api/sales', {
  cookie,
  body: {
    payment_method: 'cash',
    paid: 0,
    customer_id: customer,
    items: [{ type: 'item', product_id: P, price: 100, qty: 1, unit: 'base' }]
  }
});
check('credit sale accepted', credit.status === 200, { status: credit.status, body: credit.json?.error });
const saleId = credit.json?.sale?.id;

const before = one(db, 'SELECT COALESCE(SUM(amount),0) AS a FROM drawer_movements WHERE kind = ?', 'cash_in');
check('no drawer movement yet', Number(before.a) === 0, before);

// تحصيل 50 كاش
const pay = await call('POST', `/api/sales/${saleId}/pay`, {
  cookie, body: { amount: 50, method: 'cash' }
});
check('cash collection accepted', pay.status === 200, { status: pay.status, body: pay.json?.error });

const afterCollect = one(db, 'SELECT paid FROM sales WHERE id = ?', saleId);
check('the collection went into the invoice paid amount', Number(afterCollect.paid) === 50, afterCollect);

const drawerAfterCollect = one(db, `
  SELECT COALESCE(SUM(CASE WHEN kind = 'cash_in' THEN amount ELSE 0 END), 0) AS cash_in
  FROM drawer_movements
`);
check('a cash invoice collection adds no drawer movement (it is already in sales.paid)',
  Number(drawerAfterCollect.cash_in) === 0, drawerAfterCollect);

// فاتورة كاش 100 كمان
const cashSale = await call('POST', '/api/sales', {
  cookie,
  body: {
    payment_method: 'cash',
    items: [{ type: 'item', product_id: P, price: 100, qty: 1, unit: 'base' }]
  }
});
check('cash sale accepted', cashSale.status === 200, { status: cashSale.status });

const current = await call('GET', '/api/shifts/current', { cookie });
const expected = Number(current.json?.expected_cash ?? 0);
check('expected cash = 100 float + 100 cash sale + 50 collection = 250', expected === 250,
  { expected });

const close = await call('POST', `/api/shifts/${current.json?.shift?.id}/close`, {
  cookie, body: { counted_cash: expected }
});
check('shift closed', close.status === 200, { status: close.status, body: close.json });

const sum = close.json?.summary;
const r2 = v => Math.round(Number(v || 0) * 100) / 100;

check('net_cash includes the collection: 100 cash sale + 50 collection = 150', r2(sum?.net_cash) === 150,
  { net_cash: sum?.net_cash, components: sum?.net_cash_components });
check('opening + net_cash = expected cash', r2(sum?.expected_cash_calc) === 250,
  { recalc: sum?.expected_cash_calc });
check('expected cash matches the stored value', r2(sum?.cash?.expected) === 250,
  sum?.cash);
check('the difference is zero when the drawer holds 250',
  r2(sum?.cash?.difference) === 0, sum?.cash);

// تلات سطور المبيعات لازم يجمعوا على إجمالي الوردية بالظبط
const cashRow = r2(sum?.cash_sales);
const creditRow = r2(sum?.credit_sales);
const nonCashRow = r2(sum?.non_cash_sales);
const shiftTotal = r2(sum?.sales?.total);
check('cash + credit + non-cash = the shift sales total',
  r2(cashRow + creditRow + nonCashRow) === shiftTotal,
  { cashRow, creditRow, nonCashRow, shiftTotal });
check('cash row is the cash actually received (100 sale + 50 cash collection)',
  cashRow === 150, { cashRow });
check('transfer row is zero in this shift', r2(sum?.transfer_collections) === 0,
  { transfer: sum?.transfer_collections });
check('credit row is what is still owed (100 − 50) = 50', creditRow === 50, { creditRow });
check('non-cash row is zero in this shift', nonCashRow === 0, { nonCashRow });

// الحساب التاني: من الجداول
const sqlCashIn = one(db, `SELECT COALESCE(SUM(amount),0) AS a FROM drawer_movements WHERE kind='cash_in'`);
const sqlCashPaid = one(db, `SELECT COALESCE(SUM(paid),0) AS a FROM sales WHERE payment_method='cash'`);
check('SQL: cash sales paid 150 + drawer cash_in 0 + float 100 = 250',
  Number(sqlCashIn.a) + Number(sqlCashPaid.a) + 100 === 250,
  { cashIn: sqlCashIn.a, cashPaid: sqlCashPaid.a });

// تحصيل بغير كاش ما يدخلش الدرج
const sale2 = await call('POST', '/api/sales', {
  cookie,
  body: {
    payment_method: 'cash', paid: 0, customer_id: customer,
    items: [{ type: 'item', product_id: P, price: 40, qty: 1, unit: 'base' }]
  }
});
const transferPay = await call('POST', `/api/sales/${sale2.json.sale.id}/pay`, {
  cookie, body: { amount: 40, method: 'transfer' }
});
check('transfer collection accepted', transferPay.status === 200, { status: transferPay.status });
const afterTransfer = one(db, `SELECT COALESCE(SUM(amount),0) AS a FROM drawer_movements WHERE kind='cash_in'`);
check('a transfer collection does not touch the drawer', Number(afterTransfer.a) === 0, afterTransfer);

// فاتورة كارت + تحصيل كاش: هنا لازم تبقى حركة درج (sales.paid بتاعتها مش محسوبة نقدي)
const reopen = await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 0 } });
check('a new shift opened for the card case', reopen.status === 200, { status: reopen.status });

const cardSale = await call('POST', '/api/sales', {
  cookie,
  body: {
    payment_method: 'card', paid: 0, customer_id: customer,
    items: [{ type: 'item', product_id: P, price: 70, qty: 1, unit: 'base' }]
  }
});
const cardCollect = await call('POST', `/api/sales/${cardSale.json.sale.id}/pay`, {
  cookie, body: { amount: 70, method: 'cash' }
});
check('cash collection on a card invoice accepted', cardCollect.status === 200, { status: cardCollect.status });
const afterCard = one(db, `SELECT COALESCE(SUM(amount),0) AS a FROM drawer_movements WHERE kind='cash_in'`);
check('a cash collection on a card invoice DOES write cash_in', Number(afterCard.a) === 70, afterCard);

  // ===== سيناريو مستقل: تحصيل تحويل على فاتورة آجلة في وردية جديدة =====
  {
    const openShift = one(db, "SELECT id, opening_float FROM shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1");

    if (openShift) {
      const currentRes = await call('GET', '/api/shifts/current', { cookie });
      const expectedBefore = r2(currentRes.json?.expected_cash ?? 0);

      await call('POST', `/api/shifts/${openShift.id}/close`, {
        cookie,
        body: { counted_cash: expectedBefore }
      });
    }

    const openRes = await call('POST', '/api/shifts/open', {
      cookie,
      body: { opening_float: 0 }
    });

    const newShiftId = openRes.json?.shift?.id;

    const saleRes = await call('POST', '/api/sales', {
      cookie,
      body: {
        payment_method: 'cash',
        paid: 0,
        customer_id: customer,
        items: [{ type: 'item', product_id: P, price: 60, qty: 1, unit: 'base' }]
      }
    });

    const saleId = saleRes.json?.sale?.id;

    await call('POST', `/api/sales/${saleId}/pay`, {
      cookie,
      body: { amount: 40, method: 'transfer' }
    });

    const currentAfter = await call('GET', '/api/shifts/current', { cookie });
    const expectedForClose = r2(currentAfter.json?.expected_cash ?? 0);

    const closeRes = await call('POST', `/api/shifts/${newShiftId}/close`, {
      cookie,
      body: { counted_cash: expectedForClose }
    });

    const sum2 = closeRes.json?.summary;

    check('transfer_collections = 40', r2(sum2?.transfer_collections) === 40, `transfer_collections=${sum2?.transfer_collections}`);
    check('cash_sales = 0 (no cash in this shift)', r2(sum2?.cash_sales) === 0, `cash_sales=${sum2?.cash_sales}`);
    check('expected_cash = 0 (transfer does not affect drawer)', r2(sum2?.cash?.expected) === 0, `expected_cash=${sum2?.cash?.expected}`);
  }

summary('تحصيل الآجل الكاش والدرج');
