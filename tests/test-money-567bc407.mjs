// Money / stock behaviour of the deployed worker.
import fs from 'node:fs';
import { loadWorker, applySqlFile, applySqlText, hashPassword, q, one, loginCookie, log } from './lib.mjs';

const DB = '/tmp/misk-review-money.sqlite';
try { fs.unlinkSync(DB); } catch {}

const { db, call } = await loadWorker(DB);

db.db.exec(fs.readFileSync('/workspace/misk-fix/prod/misk-prod-backup.sql','utf8'));
for (const f of ['008-users-da50bda9.sql','009-images-1af83809.sql','011-refunds.sql','012-login-attempts.sql','013-approvals.sql','014-stock-indexes.sql','015-must-change-password.sql','016-shifts.sql','017-sale-fields.sql','018-invoice-no.sql','019-stock-expiry-tester.sql','020-stock-movement-user.sql']) {
  applySqlFile(db, f);
}
const hash = hashPassword('admin');
applySqlText(db, `UPDATE settings SET value='${hash}' WHERE key='admin_password_hash';
UPDATE users SET password_hash='${hash}', must_change_password=0 WHERE username='admin';`);

const login = await call('POST', '/api/login', { body: { username: 'admin', password: 'admin' } });
const cookie = loginCookie('admin', 'admin', login);
log('login', { status: login.status });

// seed products
applySqlText(db, `
INSERT INTO products(name,kind,unit,stock_qty,cost_per_unit,sale_price,category,min_qty,pack_unit,pack_factor,pack_price,created_at,updated_at) VALUES
 ('بخور','resale','قطعة',20,20,50,'بخور',5,'',0,0,'2026-12-30','2026-12-30'),
 ('عود','oil','جرام',1000,2,4,'عطور',100,'',0,0,'2026-12-30','2026-12-30'),
 ('زجاجة','bottle','قطعة',10,10,0,'تركيبات',0,'',0,0,'2026-12-30','2026-12-30'),
 ('كحول','supply','جرام',500,0.5,0,'خامات',50,'',0,0,'2026-12-30','2026-12-30'),
 ('كيس','supply','قطعة',100,1,0,'خامات',10,'',0,0,'2026-12-30','2026-12-30'),
 ('علبة شامبو','resale','قطعة',60,30,50,'شامبو',6,'علبة',12,600,'2026-12-30','2026-12-30');
`);
const P = Object.fromEntries(q(db, 'SELECT id, name FROM products').map(r => [r.name, r.id]));

// ---------------------------------------------------------------- 1. cash sale, fractional unit price
const s1 = await call('POST', '/api/sales', {
  cookie,
  body: { items: [{ type: 'item', product_id: P['بخور'], price: 100 / 3, qty: 3, unit: 'base' }] }
});
log('1. sale of 3 x (100/3) — client discount folded into price', {
  status: s1.status,
  sale: s1.json?.sale,
  stored: q(db, 'SELECT id, total, subtotal, discount, cost, profit FROM sales ORDER BY created_at DESC LIMIT 1'),
  items: q(db, 'SELECT qty, price, line_total FROM sale_items ORDER BY id DESC LIMIT 1')
});

// ---------------------------------------------------------------- 2. explicit discount on the API
const s2 = await call('POST', '/api/sales', {
  cookie,
  body: { items: [{ type: 'item', product_id: P['بخور'], price: 50, qty: 2, unit: 'base' }], discount: 10 }
});
log('2. sale 2x50 with discount=10', {
  status: s2.status,
  sale: s2.json?.sale,
  stored: q(db, "SELECT total, subtotal, discount FROM sales WHERE id = ?", s2.json?.sale?.id),
  items: q(db, 'SELECT qty, price, line_total FROM sale_items WHERE sale_id = ?', s2.json?.sale?.id)
});

// ---------------------------------------------------------------- 3. price trust / zero-price sale
const s3 = await call('POST', '/api/sales', {
  cookie,
  body: { items: [{ type: 'item', product_id: P['بخور'], price: 1, qty: 5, unit: 'base' }] }
});
log('3. cashier-side price control: 5 units sold at 1 each', {
  status: s3.status, sale: s3.json?.sale,
  stock: one(db, 'SELECT stock_qty FROM products WHERE id = ?', P['بخور'])
});

// ---------------------------------------------------------------- 4. credit sale, partial payment, then return
const cust = await call('POST', '/api/customers', { cookie, body: { name: 'عميل تجربة', phone: '01000000000' } });
const customerId = cust.json?.customer?.id;
const s4 = await call('POST', '/api/sales', {
  cookie,
  body: {
    items: [{ type: 'item', product_id: P['بخور'], price: 50, qty: 2, unit: 'base' }],
    customer_id: customerId,
    paid: 100
  }
});
log('4a. credit sale 100, paid 100', {
  status: s4.status, sale: s4.json?.sale,
  customer: one(db, 'SELECT balance FROM customers WHERE id = ?', customerId),
  payments: q(db, 'SELECT amount FROM customer_payments WHERE customer_id = ?', customerId)
});
const saleItemId = one(db, 'SELECT id FROM sale_items WHERE sale_id = ?', s4.json?.sale?.id).id;
const r1 = await call('POST', '/api/returns', {
  cookie,
  body: { sale_id: s4.json?.sale?.id, reason: 'مكسور', items: [{ sale_item_id: saleItemId, qty: 1 }] }
});
log('4b. return 1 of 2 units after the customer already paid in full', {
  status: r1.status, ret: r1.json?.return,
  sale_after: one(db, 'SELECT total, paid, remaining FROM sales WHERE id = ?', s4.json?.sale?.id),
  payments_sum: one(db, 'SELECT SUM(amount) AS s FROM customer_payments WHERE customer_id = ?', customerId),
  customer_balance: one(db, 'SELECT balance FROM customers WHERE id = ?', customerId)
});

// ---------------------------------------------------------------- 5. bottle sale: component stock and cost
const b1 = await call('POST', '/api/sales', {
  cookie,
  body: {
    items: [{
      type: 'bottle', qty: 2, price: 300, bottle_id: P['زجاجة'],
      oils: [{ product_id: P['عود'], grams: 50 }],
      alcohol_g: 20, alcohol_id: P['كحول'], bag_qty: 1, bag_id: P['كيس']
    }]
  }
});
log('5. two 50g bottles sold', {
  status: b1.status, sale: b1.json?.sale,
  stock: q(db, 'SELECT name, stock_qty FROM products WHERE name IN (\'عود\',\'زجاجة\',\'كحول\',\'كيس\') ORDER BY name'),
  movements: q(db, 'SELECT product_id, movement_type, qty FROM stock_movements WHERE reference_id = ?', b1.json?.sale?.id)
});
const bottleItemId = one(db, 'SELECT id FROM sale_items WHERE sale_id = ?', b1.json?.sale?.id).id;
const r2 = await call('POST', '/api/returns', {
  cookie,
  body: { sale_id: b1.json?.sale?.id, reason: 'مرتجع', items: [{ sale_item_id: bottleItemId, qty: 1 }] }
});
log('5b. return one bottle', {
  status: r2.status, ret: r2.json?.return,
  stock: q(db, 'SELECT name, stock_qty FROM products WHERE name IN (\'عود\',\'زجاجة\',\'كحول\',\'كيس\') ORDER BY name')
});

// ---------------------------------------------------------------- 6. pack sale
const s6 = await call('POST', '/api/sales', {
  cookie,
  body: { items: [{ type: 'item', product_id: P['علبة شامبو'], price: 600, qty: 2, unit: 'pack' }] }
});
log('6. two packs of 12', {
  status: s6.status, sale: s6.json?.sale,
  item: one(db, 'SELECT qty, price, line_total, unit_kind, factor, base_qty FROM sale_items WHERE sale_id = ?', s6.json?.sale?.id),
  stock: one(db, 'SELECT stock_qty FROM products WHERE id = ?', P['علبة شامبو'])
});

// ---------------------------------------------------------------- 7. purchase, avg cost, stock value
const sup = await call('POST', '/api/suppliers', { cookie, body: { name: 'مورد تجربة' } });
const supplierId = sup.json?.supplier?.id;
const p1 = await call('POST', '/api/purchases', {
  cookie,
  body: { supplier_id: supplierId, payment_method: 'cash', discount: 0, items: [{ product_id: P['بخور'], qty: 10, unit_cost: 10 }] }
});
log('7a. purchase 10 @ 10', { status: p1.status, purchase: p1.json?.purchase, items: q(db, 'SELECT purchase_id, qty, unit_cost FROM purchase_items') });
await call('POST', `/api/purchases/${p1.json?.purchase?.id}/receive`, { cookie, body: {} });
const p2 = await call('POST', '/api/purchases', {
  cookie,
  body: { supplier_id: supplierId, payment_method: 'cash', discount: 0, items: [{ product_id: P['بخور'], qty: 10, unit_cost: 20 }] }
});
await call('POST', `/api/purchases/${p2.json?.purchase?.id}/receive`, { cookie, body: {} });
log('7b. then 10 @ 20 and both received', {
  product: one(db, 'SELECT stock_qty, cost_per_unit, avg_cost, last_cost FROM products WHERE id = ?', P['بخور']),
  report: (await call('GET', '/api/reports', { cookie })).json?.stock
});

// ---------------------------------------------------------------- 8. report numbers
const rep = await call('GET', '/api/reports', { cookie });
log('8. /api/reports (last 14 days)', {
  status: rep.status,
  today_totals: rep.json?.today_totals,
  month_totals: rep.json?.month_totals,
  by_month: rep.json?.by_month,
  stock: rep.json?.stock,
  top_items: rep.json?.top_items?.slice(0, 5)
});
