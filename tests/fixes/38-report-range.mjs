// الباكدج ٢ — /api/reports?range=today|7|30|90 + top_products/bottom_products
// + sales_today[].items لازم تكون مصفوفة مش نص.
// كل رقم في الـAPI بيتقابل بحساب تاني مستقل بـSQL على نفس الجداول.
import { freshDb, addProduct, check, summary, q, one } from './h.mjs';

const { db, call, cookie } = await freshDb('38');

// قرار المنتج (2026-12-31): المرتجع الكاش بيطلب وردية مفتوحة زي المصروف الكاش.
await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 0 } });

const A = addProduct(db, { name: 'عود كمبودي', stock_qty: 100, cost_per_unit: 10, sale_price: 30 });
const B = addProduct(db, { name: 'مسك أبيض', stock_qty: 100, cost_per_unit: 5, sale_price: 20 });
const C = addProduct(db, { name: 'عنبر', stock_qty: 100, cost_per_unit: 8, sale_price: 25 });
const D = addProduct(db, { name: 'زجاجة فاضية', stock_qty: 100, cost_per_unit: 2, sale_price: 5 });

async function sell(lines) {
  const res = await call('POST', '/api/sales', {
    cookie,
    body: { items: lines.map(line => ({ type: 'item', price: line.price, qty: line.qty, unit: 'base', product_id: line.id })) }
  });
  if (res.status !== 200) throw new Error('sale failed ' + JSON.stringify(res.json));
  return res.json.sale;
}

// 3 عود + 2 مسك في فاتورة، و 1 عنبر في فاتورة تانية. الزجاجة مش بتتباع خالص.
const sale1 = await sell([{ id: A, price: 30, qty: 3 }, { id: B, price: 20, qty: 2 }]);
await sell([{ id: C, price: 25, qty: 1 }]);

// مرتجع: قطعة عود واحدة
const saleDetail = await call('GET', `/api/sales/${sale1.id}`, { cookie });
const firstItem = (saleDetail.json.items || []).find(item => item.name === 'عود كمبودي');
const ret = await call('POST', '/api/returns', {
  cookie,
  body: { sale_id: sale1.id, reason: 'عيب', items: [{ sale_item_id: firstItem.id, qty: 1 }] }
});
check('return accepted', ret.status === 200, { status: ret.status, body: ret.json?.error });

function isoDay(offset) {
  const now = new Date();
  const cairo = new Date(now.toLocaleString('en-US', { timeZone: 'Africa/Cairo' }));
  cairo.setDate(cairo.getDate() + offset);
  return cairo.toISOString().slice(0, 10);
}

// ── المدى ────────────────────────────────────────────────────────────────
const today = await call('GET', '/api/reports?range=today', { cookie });
check('range=today answers 200', today.status === 200, { status: today.status });
check('range=today echoes "today"', today.json?.range === 'today', today.json?.range);
check('range=today from = to = Cairo today', today.json?.from === isoDay(0) && today.json?.to === isoDay(0),
  { from: today.json?.from, to: today.json?.to, cairoToday: isoDay(0) });
check('range=today by_day has one bucket', (today.json?.by_day || []).length === 1,
  (today.json?.by_day || []).map(row => row.day));

for (const [key, days] of [['7', 7], ['30', 30], ['90', 90]]) {
  const res = await call('GET', `/api/reports?range=${key}`, { cookie });
  const buckets = res.json?.by_day || [];
  check(`range=${key} by_day has ${days} buckets`, buckets.length === days, buckets.length);
  check(`range=${key} starts ${days - 1} days back`, res.json?.from === isoDay(-(days - 1)),
    { from: res.json?.from, expected: isoDay(-(days - 1)) });
  check(`range=${key} ends today`, res.json?.to === isoDay(0), res.json?.to);
  check(`range=${key} echoes "${key}"`, res.json?.range === key, res.json?.range);
}

const bogus = await call('GET', '/api/reports?range=abc', { cookie });
check('invalid range falls back to the default (last14)', bogus.json?.range === 'last14', bogus.json?.range);
check('invalid range still returns 14 buckets', (bogus.json?.by_day || []).length === 14, (bogus.json?.by_day || []).length);

const bare = await call('GET', '/api/reports', { cookie });
check('no range keeps the old default', bare.json?.range === 'last14', bare.json?.range);

// ── الأصناف: قمة وقاع ──────────────────────────────────────────────────────
const month = await call('GET', '/api/reports?range=30', { cookie });
const top = month.json?.top_products || [];
const bottom = month.json?.bottom_products || [];

check('top_products is an array', Array.isArray(top), typeof month.json?.top_products);
check('bottom_products is an array', Array.isArray(bottom), typeof month.json?.bottom_products);

const topQty = top.map(row => row.qty);
check('top_products sorted by qty desc',
  topQty.every((value, i) => i === 0 || topQty[i - 1] >= value), topQty);

const bottomQty = bottom.map(row => row.qty);
check('bottom_products sorted by qty asc',
  bottomQty.every((value, i) => i === 0 || bottomQty[i - 1] <= value), bottomQty);

check('bottom_products only lists products sold at least once',
  bottom.every(row => row.qty > 0), bottom.map(row => `${row.name}:${row.qty}`));
check('a product never sold is in neither list',
  !top.concat(bottom).some(row => row.name === 'زجاجة فاضية'),
  top.concat(bottom).map(row => row.name));

// ── الحساب التاني: نفس الأرقام من SQL مباشرة على الجداول ────────────────────
const sqlQty = new Map(
  q(db, `
    SELECT si.name AS name, SUM(si.base_qty) AS qty
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    GROUP BY si.name
  `).map(row => [row.name, Number(row.qty)])
);
for (const item of q(db, `
  SELECT ri.name AS name, SUM(ri.base_qty) AS qty
  FROM return_items ri
  JOIN returns r ON r.id = ri.return_id AND r.status = 'posted'
  GROUP BY ri.name
`)) {
  sqlQty.set(item.name, (sqlQty.get(item.name) || 0) - Number(item.qty));
}

let qtyMatch = true;
const qtyDetail = [];
for (const row of top.concat(bottom)) {
  const expected = sqlQty.get(row.name);
  if (expected !== row.qty) {
    qtyMatch = false;
    qtyDetail.push({ name: row.name, api: row.qty, sql: expected });
  }
}
check('every reported qty equals the SQL recount', qtyMatch, qtyDetail);

const sqlRevenue = new Map(
  q(db, `
    SELECT si.name AS name, SUM(COALESCE(si.net_line_total, si.line_total)) AS revenue
    FROM sale_items si
    GROUP BY si.name
  `).map(row => [row.name, Number(row.revenue)])
);
for (const item of q(db, `
  SELECT ri.name AS name, SUM(ri.qty * ri.price) AS revenue
  FROM return_items ri
  JOIN returns r ON r.id = ri.return_id AND r.status = 'posted'
  GROUP BY ri.name
`)) {
  sqlRevenue.set(item.name, (sqlRevenue.get(item.name) || 0) - Number(item.revenue));
}

let revenueMatch = true;
const revenueDetail = [];
for (const row of top.concat(bottom)) {
  const expected = Math.round((sqlRevenue.get(row.name) || 0) * 100) / 100;
  if (Math.abs(expected - row.revenue) > 0.005) {
    revenueMatch = false;
    revenueDetail.push({ name: row.name, api: row.revenue, sql: expected });
  }
}
check('every reported revenue equals the SQL recount', revenueMatch, revenueDetail);

const perfume = top.find(row => row.name === 'عود كمبودي');
check('عود: 3 اتجار و 1 اترجع = 2', perfume?.qty === 2, perfume);
check('عود: الإيراد 3×30 − 30 = 60', perfume?.revenue === 60, perfume);

const b = top.find(row => row.name === 'مسك أبيض');
check('مسك: 2 قطعة = 40', b?.qty === 2 && b?.revenue === 40, b);

const c = top.find(row => row.name === 'عنبر');
check('عنبر: 1 قطعة = 25', c?.qty === 1 && c?.revenue === 25, c);

check('top_products never lists more than 10', top.length <= 10, top.length);
check('bottom_products never lists more than 10', bottom.length <= 10, bottom.length);

// ── month_totals لازم تفضل على الشهر الحقيقي مهما كان المدى ──────────────
const monthToday = (await call('GET', '/api/reports?range=today', { cookie })).json?.month_totals;
const month7 = (await call('GET', '/api/reports?range=7', { cookie })).json?.month_totals;
const month30 = (await call('GET', '/api/reports?range=30', { cookie })).json?.month_totals;
const month90 = (await call('GET', '/api/reports?range=90', { cookie })).json?.month_totals;

const sameMonth = [month7, month30, month90].every(row =>
  JSON.stringify(row) === JSON.stringify(monthToday)
);
check('month_totals does not change with the range', sameMonth,
  { today: monthToday, d7: month7, d30: month30, d90: month90 });

const sqlMonth = one(db, `
  SELECT COALESCE(SUM(total),0) AS s, COALESCE(SUM(cost),0) AS c
  FROM sales WHERE invoice_type = 'sale'
`);
const sqlMonthReturns = one(db, `SELECT COALESCE(SUM(total),0) AS total FROM returns WHERE status='posted'`);
const sqlMonthExpenses = one(db, `SELECT COALESCE(SUM(amount),0) AS e FROM expenses`);
const r3 = v => Math.round(Number(v || 0) * 100) / 100;

check('month_totals.s matches the SQL month total',
  r3(monthToday?.s) === r3(Number(sqlMonth.s) - Number(sqlMonthReturns.total)),
  { api: monthToday?.s, sql: r3(Number(sqlMonth.s) - Number(sqlMonthReturns.total)) });
check('month_totals.e matches the SQL month expenses',
  r3(monthToday?.e) === r3(sqlMonthExpenses.e),
  { api: monthToday?.e, sql: sqlMonthExpenses.e });

// ── items في /api/state ───────────────────────────────────────────────────
const state = await call('GET', '/api/state', { cookie });
const salesToday = state.json?.sales_today || [];
check('state has today sales', salesToday.length >= 2, salesToday.length);

const firstSale = salesToday.find(row => Array.isArray(row.items) && row.items.length);
check('sales_today[].items is an array', Array.isArray(firstSale?.items), typeof firstSale?.items);
check('items carry name/qty/price/total',
  !!firstSale?.items?.[0] &&
  typeof firstSale.items[0].name === 'string' &&
  typeof firstSale.items[0].qty === 'number' &&
  typeof firstSale.items[0].price === 'number' &&
  typeof firstSale.items[0].total === 'number',
  firstSale?.items?.[0]);
check('items_text stays a readable string',
  typeof firstSale?.items_text === 'string' && firstSale.items_text.length > 0,
  firstSale?.items_text);

// مجموع سطور الفواتير لازم يساوي total الفاتورة لما مفيش خصم على الفاتورة
const saleRow = one(db, 'SELECT total FROM sales WHERE id = ?', sale1.id);
const saleFromState = salesToday.find(row => row.id === sale1.id);
const lineSum = Math.round(
  (saleFromState?.items || []).reduce((sum, item) => sum + item.total, 0) * 100
) / 100;
check('sum of item totals = invoice total', Math.abs(lineSum - Number(saleRow.total)) < 0.005,
  { lineSum, invoice: Number(saleRow.total), items: (saleFromState?.items || []).length });
check('the invoice carries both lines', (saleFromState?.items || []).length === 2,
  (saleFromState?.items || []).map(item => `${item.name}:${item.qty}`));

summary('الباكدج ٢ — تقارير بالمدى + أعلى/أقل الأصناف');
