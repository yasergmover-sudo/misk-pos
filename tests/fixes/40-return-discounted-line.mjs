// مرتجع على سطر عليه خصم: الإيراد لازم ينقص بنصيب المرتجع من الصافي (بعد الخصم)،
// مش qty × price. ده اللي ديبسيك لقطه في مراجعة الباكدج ٢.
import { freshDb, addProduct, check, summary, q, one } from './h.mjs';

const { db, call, cookie } = await freshDb('40');

// قرار المنتج (2026-12-31): المرتجع الكاش بيطلب وردية مفتوحة زي المصروف الكاش.
await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 0 } });

const P = addProduct(db, { name: 'عود', stock_qty: 50, cost_per_unit: 10, sale_price: 100 });

// سطرين بـ100، خصم 20% على السطر → الصافي 160
const sale = await call('POST', '/api/sales', {
  cookie,
  body: {
    payment_method: 'cash',
    items: [{
      type: 'item', product_id: P, price: 100, qty: 2, unit: 'base',
      discount: { mode: 'percent', value: 20 }
    }]
  }
});
check('sale with a line discount accepted', sale.status === 200, { status: sale.status, body: sale.json?.error });

const line = one(db, 'SELECT qty, price, line_total, net_line_total FROM sale_items LIMIT 1');
check('line total is 200 before the discount', Number(line.line_total) === 200, line);
check('net line total is 160 after 20%', Number(line.net_line_total) === 160, line);

const detail = await call('GET', `/api/sales/${sale.json.sale.id}`, { cookie });
const item = (detail.json.items || [])[0];
const ret = await call('POST', '/api/returns', {
  cookie,
  body: { sale_id: sale.json.sale.id, reason: 'عيب', items: [{ sale_item_id: item.id, qty: 1 }] }
});
check('return of one unit accepted', ret.status === 200, { status: ret.status, body: ret.json?.error });

const report = await call('GET', '/api/reports?range=today', { cookie });
const row = (report.json?.top_products || []).find(entry => entry.name === 'عود');

check('qty is 1 after returning one of two', row?.qty === 1, row);
check('revenue is the net share (80), not the pre-discount price (100)', row?.revenue === 80, row);
check('cost stays 10', row?.cost === 10, row);
check('profit is 70', row?.profit === 70, row);

// الحساب التاني: من الجداول مباشرة
const sqlRow = one(db, `
  SELECT SUM(COALESCE(si.net_line_total, si.line_total)) AS net
  FROM sale_items si
`);
const sqlReturn = one(db, `
  SELECT SUM(ri.qty * ri.price) AS gross
  FROM return_items ri
`);
check('SQL: net revenue 160, returned gross 100 — the two numbers the bug mixed up',
  Number(sqlRow.net) === 160 && Number(sqlReturn.gross) === 100,
  { net: sqlRow.net, returnedGross: sqlReturn.gross });

summary('مرتجع على سطر بخصم — إيراد الصنف');
