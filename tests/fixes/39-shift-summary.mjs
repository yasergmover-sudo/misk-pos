// ملخص الوردية بعد الإقفال — الأرقام بتتحسب في السيرفر من الجداول،
// والاختبار بيعيد نفس الحساب بـSQL مستقل على نفس القاعدة ويقارن رقماً برقم.
import { freshDb, addProduct, check, summary, q, one } from './h.mjs';

const { db, call, cookie } = await freshDb('39');

const A = addProduct(db, { name: 'عود', stock_qty: 50, cost_per_unit: 10, sale_price: 30 });
const B = addProduct(db, { name: 'مسك', stock_qty: 50, cost_per_unit: 4, sale_price: 20 });

const open = await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 200 } });
check('shift opened', open.status === 200, { status: open.status, body: open.json?.error });

async function sell(lines) {
  const res = await call('POST', '/api/sales', {
    cookie,
    body: {
      items: lines.map(line => ({
        type: 'item', product_id: line.id, price: line.price, qty: line.qty, unit: 'base'
      })),
      payment_method: 'cash'
    }
  });
  if (res.status !== 200) throw new Error('sale failed ' + JSON.stringify(res.json));
  return res.json.sale;
}

const sale1 = await sell([{ id: A, price: 30, qty: 2 }, { id: B, price: 20, qty: 1 }]);
await sell([{ id: B, price: 20, qty: 3 }]);

// فاتورة كارت: لازم تزود المبيعات وما تلمسش الصافي النقدي
const cardSale = await call('POST', '/api/sales', {
  cookie,
  body: {
    payment_method: 'card',
    items: [{ type: 'item', product_id: B, price: 20, qty: 1, unit: 'base' }]
  }
});
check('card sale accepted', cardSale.status === 200, { status: cardSale.status, body: cardSale.json?.error });

const expense = await call('POST', '/api/expenses', {
  cookie, body: { category: 'نقل', amount: 15, note: 'تاكسي', payment_method: 'cash' }
});
check('expense recorded inside the shift', expense.status === 200, { status: expense.status, body: expense.json?.error });

const detail = await call('GET', `/api/sales/${sale1.id}`, { cookie });
const item = (detail.json.items || []).find(row => row.name === 'عود');
const ret = await call('POST', '/api/returns', {
  cookie, body: { sale_id: sale1.id, reason: 'عيب', items: [{ sale_item_id: item.id, qty: 1 }] }
});
check('return recorded inside the shift', ret.status === 200, { status: ret.status, body: ret.json?.error });

const current = await call('GET', '/api/shifts/current', { cookie });
const expectedCash = Number(current.json?.expected_cash ?? 0);
const shiftId = current.json?.shift?.id || current.json?.id;

const close = await call('POST', `/api/shifts/${shiftId}/close`, {
  cookie, body: { counted_cash: expectedCash }
});
check('shift closed', close.status === 200, { status: close.status, body: close.json });

const sum = close.json?.summary;
check('close returns a summary', !!sum, Object.keys(close.json || {}));

// ── الحساب التاني: SQL مستقل ────────────────────────────────────────────
const sqlSales = one(db, `
  SELECT COUNT(*) AS count, COALESCE(SUM(total),0) AS total,
         COALESCE(SUM(cost),0) AS cost
  FROM sales WHERE invoice_type = 'sale' AND created_at >= ? AND created_at <= ?
`, sum?.opened_at, sum?.closed_at);
const sqlReturns = one(db, `
  SELECT COUNT(*) AS count, COALESCE(SUM(total),0) AS total, COALESCE(SUM(cost),0) AS cost
  FROM returns WHERE status = 'posted' AND created_at >= ? AND created_at <= ?
`, sum?.opened_at, sum?.closed_at);
const sqlExpenses = one(db, `
  SELECT COUNT(*) AS count, COALESCE(SUM(amount),0) AS total
  FROM expenses WHERE created_at >= ? AND created_at <= ?
`, sum?.opened_at, sum?.closed_at);

const r2 = value => Math.round(Number(value || 0) * 100) / 100;

check('sales total matches SQL', r2(sum?.sales?.total) === r2(sqlSales.total),
  { api: sum?.sales?.total, sql: sqlSales.total });
check('sales count matches SQL', sum?.sales?.count === Number(sqlSales.count),
  { api: sum?.sales?.count, sql: Number(sqlSales.count) });
check('sales cost matches SQL', r2(sum?.sales?.cost) === r2(sqlSales.cost),
  { api: sum?.sales?.cost, sql: sqlSales.cost });
check('returns total matches SQL', r2(sum?.returns?.total) === r2(sqlReturns.total),
  { api: sum?.returns?.total, sql: sqlReturns.total });
check('expenses total matches SQL', r2(sum?.expenses?.total) === r2(sqlExpenses.total),
  { api: sum?.expenses?.total, sql: sqlExpenses.total });

// 2×30 + 1×20 + 3×20 = 140 مبيعات، مرتجع 30، مصروف 15
check('sales are 160 (140 cash + 20 card)', r2(sum?.sales?.total) === 160, sum?.sales?.total);
check('returns are 30', r2(sum?.returns?.total) === 30, sum?.returns?.total);
check('expenses are 15', r2(sum?.expenses?.total) === 15, sum?.expenses?.total);

const comp = sum?.net_cash_components || {};
const expectedCashNet = r2(
  Number(comp.cash_paid) - Number(comp.cash_refunds) + Number(comp.cash_in)
  - Number(comp.cash_out) - Number(comp.petty)
);
const expectedProfit = r2(
  Number(sum?.sales?.total) - Number(sum?.returns?.total) - Number(sum?.sales?.cost)
  + Number(sum?.returns?.cost) - Number(sum?.expenses?.total)
);
check('net_cash = sales − returns − expenses', r2(sum?.net_cash) === expectedCashNet,
  { api: sum?.net_cash, recomputed: expectedCashNet });
check('profit = net_cash − cost + returned cost', r2(sum?.profit) === expectedProfit,
  { api: sum?.profit, recomputed: expectedProfit });
check('net_cash counts cash only: 140 cash − 30 refund − 15 petty = 95',
  r2(sum?.net_cash) === 95, { net_cash: sum?.net_cash, components: comp });
check('the card invoice stays out of net_cash but inside sales',
  r2(sum?.non_cash_sales) === 20 && r2(sum?.cash_sales) === 140,
  { cash: sum?.cash_sales, non_cash: sum?.non_cash_sales });
check('opening + net_cash = expected cash', r2(sum?.expected_cash_calc) === r2(200 + 95),
  { recalc: sum?.expected_cash_calc });
check('profit stays sales − returns − cost + returned cost − expenses',
  r2(sum?.profit) === r2(
    Number(sum?.sales?.total) - Number(sum?.returns?.total)
    - Number(sum?.sales?.cost) + Number(sum?.returns?.cost) - Number(sum?.expenses?.total)
  ), sum?.profit);
check('no bare «net» field is returned', sum && !('net' in sum), Object.keys(sum || {}));

check('cash block echoes the close', r2(sum?.cash?.counted) === r2(expectedCash) &&
  r2(sum?.cash?.expected) === r2(expectedCash) && r2(sum?.cash?.difference) === 0,
  sum?.cash);
check('opening float carried through', r2(sum?.cash?.opening_float) === 200, sum?.cash?.opening_float);

const topQty = (sum?.top_products || []).map(row => row.qty);
check('top products sorted by qty desc',
  topQty.every((value, i) => i === 0 || topQty[i - 1] >= value), topQty);
check('top products cover the shift lines', (sum?.top_products || []).length === 2,
  (sum?.top_products || []).map(row => row.name));
check('shift top products never more than 5', (sum?.top_products || []).length <= 5,
  (sum?.top_products || []).length);

// المحفظة: النقدية المتوقعة = فكة + مبيعات كاش − مرتجع كاش − مصروف
const drawer = one(db, 'SELECT opening_float, counted_cash, expected_cash, difference FROM shifts WHERE id = ?', shiftId);
check('expected cash = 200 + 140 cash − 30 refund − 15 petty = 295 (the card sale is not in the drawer)',
  r2(drawer.expected_cash) === 295, drawer);
check('counted equals expected so the difference is zero', r2(drawer.difference) === 0, drawer);

// ── آخر وردية: نفس الأرقام من غير ما الكاشير يكون فاتح الوردية ──────────
const last = await call('GET', '/api/shifts/last', { cookie });
check('last-shift endpoint answers 200', last.status === 200, { status: last.status });
check('last shift is the one we just closed', last.json?.shift?.id === shiftId,
  { got: last.json?.shift?.id, expected: shiftId });
check('last shift summary repeats the same sales total',
  r2(last.json?.summary?.sales?.total) === r2(sum?.sales?.total),
  { last: last.json?.summary?.sales?.total, closed: sum?.sales?.total });
check('last shift summary repeats net_cash and profit',
  r2(last.json?.summary?.net_cash) === r2(sum?.net_cash) &&
  r2(last.json?.summary?.profit) === r2(sum?.profit),
  { last: last.json?.summary?.net_cash, closed: sum?.net_cash });
check('last shift keeps the opening float',
  r2(last.json?.summary?.cash?.opening_float) === 200,
  last.json?.summary?.cash);

summary('ملخص الوردية بعد الإقفال');
