// Permissions, purchases, product save, report labels, stock-in rounding.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { loadWorker, applySqlFile, applySqlText, hashPassword, q, one, loginCookie, log } from './lib.mjs';

const DB = '/tmp/misk-review-flows.sqlite';
try { fs.unlinkSync(DB); } catch {}

const { db, call } = await loadWorker(DB);
db.db.exec(fs.readFileSync('/workspace/misk-fix/prod/misk-prod-backup.sql', 'utf8'));
applySqlFile(db, '008-users-da50bda9.sql');
applySqlFile(db, '009-images-1af83809.sql');
applySqlFile(db, '011-refunds.sql');
applySqlFile(db, '012-login-attempts.sql');
applySqlFile(db, '013-approvals.sql');
applySqlFile(db, '014-stock-indexes.sql');
applySqlFile(db, '015-must-change-password.sql');
applySqlFile(db, '016-shifts.sql');
applySqlFile(db, '017-sale-fields.sql');
applySqlFile(db, '018-invoice-no.sql');
applySqlFile(db, '019-stock-expiry-tester.sql');
applySqlFile(db, '020-stock-movement-user.sql');

const adminHash = hashPassword('adminpw');
applySqlText(db, `UPDATE settings SET value='${adminHash}' WHERE key='admin_password_hash';
UPDATE users SET password_hash='${adminHash}', must_change_password=0 WHERE username='admin';
INSERT INTO users(username,password_hash,role,active,created_at) VALUES('cashier1','${hashPassword('cashpw')}','cashier',1,'2026-12-30');`);

const adminLogin = await call('POST', '/api/login', { body: { username: 'admin', password: 'adminpw' } });
const admin = loginCookie('admin', 'adminpw', adminLogin);
const cashLogin = await call('POST', '/api/login', { body: { username: 'cashier1', password: 'cashpw' } });
const cashier = loginCookie('cashier1', 'cashpw', cashLogin);
log('logins', { admin: adminLogin.status, cashier: cashLogin.status, cashierRole: cashLogin.json?.user?.role });

applySqlText(db, `
INSERT INTO products(name,kind,unit,stock_qty,cost_per_unit,sale_price,category,min_qty,created_at,updated_at) VALUES
 ('بخور','resale','قطعة',20,20,50,'بخور',5,'2026-12-30','2026-12-30'),
 ('عود','oil','جرام',1000,2,4,'عطور',100,'2026-12-30','2026-12-30');
`);
const P = Object.fromEntries(q(db, 'SELECT id, name FROM products').map(r => [r.name, r.id]));

// ---------------------------------------------------------------- T1 permissions
const t1 = {};
t1.stockIn = await call('POST', `/api/products/${P['بخور']}/stock-in`, { cookie: cashier, body: { qty: 10, unit_cost: 5 } });
t1.adjust = await call('POST', `/api/products/${P['بخور']}/adjust`, { cookie: cashier, body: { new_qty: 3, reason: 'جرد كاشير' } });
t1.status = await call('POST', `/api/products/${P['بخور']}/status`, { cookie: cashier, body: { active: false } });
t1.statePost = await call('POST', '/api/state', { cookie: cashier, body: { settings: {}, products: [] } });
t1.reports = await call('GET', '/api/reports', { cookie: cashier });
t1.expense = await call('POST', '/api/expenses', { cookie: cashier, body: { category: 'إيجار', amount: 100 } });
const cust = await call('POST', '/api/customers', { cookie: cashier, body: { name: 'عميل كاشير' } });
t1.customerDelete = await call('DELETE', `/api/customers/${cust.json?.customer?.id}`, { cookie: cashier });
const st = await call('GET', '/api/state', { cookie: cashier });
t1.stateLeak = {
  productKeys: Object.keys(st.json?.products?.[0] || {}),
  todayTotals: st.json?.totals?.today
};
const rep = await call('GET', '/api/reports', { cookie: admin });
log('T1 what a cashier account can do', {
  stock_in: t1.stockIn.status,
  adjust_stock: t1.adjust.status,
  product_status: t1.status.status,
  post_state: t1.statePost.status,
  reports: t1.reports.status,
  add_expense: t1.expense.status,
  delete_customer: t1.customerDelete.status,
  cashier_sees_costs: 'cost_per_unit' in (t1.stateLeak.productKeys ? Object.fromEntries(t1.stateLeak.productKeys.map(k => [k, 1])) : {}),
  product_fields_returned: t1.stateLeak.productKeys
});

// ---------------------------------------------------------------- T2 two purchases in the same millisecond
const sup = await call('POST', '/api/suppliers', { cookie: admin, body: { name: 'مورد' } });
const supplierId = sup.json?.supplier?.id;
const RealDate = Date;
function freeze(iso) {
  globalThis.Date = class extends RealDate {
    constructor(...args) { if (args.length === 0) super(iso); else super(...args); }
    static now() { return new RealDate(iso).getTime(); }
  };
}
freeze('2026-12-30T01:00:00.000Z');
const pa = await call('POST', '/api/purchases', { cookie: admin, body: { supplier_id: supplierId, items: [{ product_id: P['بخور'], qty: 5, unit_cost: 10 }] } });
const pb = await call('POST', '/api/purchases', { cookie: admin, body: { supplier_id: supplierId, items: [{ product_id: P['عود'], qty: 7, unit_cost: 2 }] } });
globalThis.Date = RealDate;
log('T2 two purchases saved in the same millisecond', {
  first: pa.json?.purchase,
  second: pb.json?.purchase,
  purchase_rows: q(db, 'SELECT id, created_at FROM purchases'),
  item_rows: q(db, 'SELECT id, purchase_id, product_id, qty FROM purchase_items')
});

// ---------------------------------------------------------------- T3 product created with opening stock, then cost edited
const before = await call('GET', '/api/state', { cookie: admin });
const productsPayload = before.json.products.concat([{
  id: null, name: 'صنف جديد', kind: 'resale', unit: 'قطعة', stock_qty: 500,
  cost_per_unit: 10, sale_price: 30, category: 'بخور', min_qty: 5,
  pack_unit: '', pack_factor: 0, pack_price: 0, allow_pack_break: 0,
  description: '', image_key: '', rev: ''
}]);
const created = await call('POST', '/api/state', { cookie: admin, body: { settings: before.json.settings, products: productsPayload } });
const newProd = one(db, "SELECT id, stock_qty, cost_per_unit, avg_cost FROM products WHERE name='صنف جديد'");
log('T3a product created with 500 in stock', {
  status: created.status,
  product: newProd,
  movements_for_it: q(db, 'SELECT count(*) AS n FROM stock_movements WHERE product_id = ?', newProd.id)
});

// give it an average cost, then edit the cost through the product form
applySqlText(db, `UPDATE products SET avg_cost = 40 WHERE id = ${newProd.id}`);
const before2 = await call('GET', '/api/state', { cookie: admin });
const edited = before2.json.products.map(p => p.id === newProd.id ? { ...p, cost_per_unit: 70 } : p);
await call('POST', '/api/state', { cookie: admin, body: { settings: before2.json.settings, products: edited } });
const afterEdit = one(db, 'SELECT stock_qty, cost_per_unit, avg_cost FROM products WHERE id = ?', newProd.id);
const saleAfterEdit = await call('POST', '/api/sales', { cookie: admin, body: { items: [{ type: 'item', product_id: newProd.id, price: 30, qty: 1, unit: 'base' }] } });
log('T3b cost edited to 70 in the product form, then one unit sold', {
  product_after_edit: afterEdit,
  sale_cost: saleAfterEdit.json?.sale?.cost,
  sale_profit: saleAfterEdit.json?.sale?.profit
});

// ---------------------------------------------------------------- T4 report "out of stock" number
applySqlText(db, `UPDATE products SET stock_qty = 100, active = 1`);
for (let i = 0; i < 3; i++) {
  await call('POST', '/api/sales', { cookie: admin, body: { items: [{ type: 'item', product_id: P['بخور'], price: 50, qty: 1, unit: 'base' }] } });
}
const report2 = await call('GET', '/api/reports', { cookie: admin });
log('T4 report stock card after 3 sales, nothing out of stock', {
  stock: report2.json?.stock,
  sale_movements_in_range: one(db, "SELECT count(*) AS n FROM stock_movements WHERE movement_type='sale' AND qty < 0"),
  products_with_zero_stock: q(db, 'SELECT name, stock_qty FROM products WHERE stock_qty = 0')
});

// ---------------------------------------------------------------- T5 stock-in cost rounding
const si1 = await call('POST', `/api/products/${P['عود']}/stock-in`, { cookie: admin, body: { qty: 3, unit_cost: 10 } });
const si2 = await call('POST', `/api/products/${P['عود']}/stock-in`, { cookie: admin, body: { qty: 1, unit_cost: 3.33 } });
log('T5 stock-in cost averaging', {
  after_first: si1.json?.product?.cost_per_unit,
  after_second: si2.json?.product?.cost_per_unit,
  stored: one(db, 'SELECT stock_qty, cost_per_unit, avg_cost FROM products WHERE id = ?', P['عود'])
});

// ---------------------------------------------------------------- T8 month bucketing at the Cairo month boundary
applySqlText(db, `INSERT INTO sales(id,created_at,total,subtotal,cost,profit,discount,override,paid,remaining)
VALUES ('monthboundary','2026-11-30T22:30:00.000Z',100,100,40,60,0,0,100,0);`);
const report3 = await call('GET', '/api/report?month=2026-12', { cookie: admin });
const report4 = await call('GET', '/api/report?month=2026-11', { cookie: admin });
log('T8 a sale at 00:30 Cairo on 1 Dec (22:30 UTC on 30 Nov)', {
  december_month_totals: report3.json?.month_totals,
  november_month_totals: report4.json?.month_totals,
  by_month: report3.json?.by_month
});

// ---------------------------------------------------------------- T6 return more than sold
const s = await call('POST', '/api/sales', { cookie: admin, body: { items: [{ type: 'item', product_id: P['بخور'], price: 50, qty: 2, unit: 'base' }] } });
const itemId = one(db, 'SELECT id FROM sale_items WHERE sale_id = ?', s.json?.sale?.id).id;
const rA = await call('POST', '/api/returns', { cookie: admin, body: { sale_id: s.json?.sale?.id, reason: 'سبب', items: [{ sale_item_id: itemId, qty: 1 }] } });
const rB = await call('POST', '/api/returns', { cookie: admin, body: { sale_id: s.json?.sale?.id, reason: 'سبب', items: [{ sale_item_id: itemId, qty: 2 }] } });
log('T6 return 1 then return 2 of a 2-unit line', { first: rA.status, second: rB.status, secondBody: rB.json });

// ---------------------------------------------------------------- T7 override sale on empty stock then return
const zero = one(db, "SELECT id FROM products WHERE name='بخور'").id;
applySqlText(db, 'UPDATE products SET active = 1');
applySqlText(db, `UPDATE products SET stock_qty = 0 WHERE id = ${zero}`);
const ov = await call('POST', '/api/sales', {
  cookie: admin,
  body: { items: [{ type: 'item', product_id: zero, price: 50, qty: 5, unit: 'base' }], override: true, admin_password: 'adminpw' }
});
const ovItem = one(db, 'SELECT id FROM sale_items WHERE sale_id = ?', ov.json?.sale?.id)?.id;
const ovReturn = await call('POST', '/api/returns', { cookie: admin, body: { sale_id: ov.json?.sale?.id, reason: 'إرجاع', items: [{ sale_item_id: ovItem, qty: 5 }] } });
log('T7 override sale with zero stock, then returning all of it', {
  sale_status: ov.status,
  stock_after_sale: one(db, 'SELECT stock_qty FROM products WHERE id = ?', zero),
  return_status: ovReturn.status,
  stock_after_return: one(db, 'SELECT stock_qty FROM products WHERE id = ?', zero)
});
