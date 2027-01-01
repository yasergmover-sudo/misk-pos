import fs from 'node:fs';
import { loadWorker, applySqlFile, applySqlText, hashPassword, q, one, loginCookie, log } from './lib.mjs';

const DB = '/tmp/misk-review-flows2.sqlite';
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
INSERT INTO users(username,password_hash,role,active,created_at) VALUES('cashier1','${hashPassword('cashpw')}','cashier',1,'2026-12-30');
INSERT INTO products(name,kind,unit,stock_qty,cost_per_unit,sale_price,category,min_qty,created_at,updated_at) VALUES
 ('بخور','resale','قطعة',100,20,50,'بخور',5,'2026-12-30','2026-12-30');`);
const admin = loginCookie('admin', 'adminpw', await call('POST', '/api/login', { body: { username: 'admin', password: 'adminpw' } }));
const cashier = loginCookie('cashier1', 'cashpw', await call('POST', '/api/login', { body: { username: 'cashier1', password: 'cashpw' } }));
const pid = one(db, "SELECT id FROM products WHERE name='بخور'").id;

// A: cash sale 100 then return 50 (no customer on the sale)
const s = await call('POST', '/api/sales', { cookie: admin, body: { items: [{ type: 'item', product_id: pid, price: 50, qty: 2, unit: 'base' }] } });
const sid = s.json?.sale?.id;
const itemId = one(db, 'SELECT id FROM sale_items WHERE sale_id = ?', sid).id;
const r = await call('POST', '/api/returns', { cookie: admin, body: { sale_id: sid, reason: 'مرتجع', items: [{ sale_item_id: itemId, qty: 1 }] } });
log('A cash sale 100 paid 100, then 50 returned', {
  sale_before: { total: 100, paid: 100 },
  sale_after: one(db, 'SELECT total, paid, remaining FROM sales WHERE id = ?', sid),
  return_row: one(db, 'SELECT total, cost FROM returns WHERE sale_id = ?', sid),
  payments_recorded: q(db, 'SELECT count(*) AS n FROM customer_payments')
});

// B: what a cashier sees in /api/state and /api/returns
const st = await call('GET', '/api/state', { cookie: cashier });
const rl = await call('GET', '/api/returns?limit=20', { cookie: cashier });
const sl = await call('GET', '/api/sales?limit=20', { cookie: cashier });
log('B cashier visibility', {
  state_sales_today: st.json?.sales_today,
  state_totals_today: st.json?.totals?.today,
  returns_cost_visible: rl.json?.returns?.[0]?.cost,
  sales_cost_visible: sl.json?.sales?.[0]?.cost
});

// C: purchase with a discount, then receive
const sup = await call('POST', '/api/suppliers', { cookie: admin, body: { name: 'مورد' } });
const supplierId = sup.json?.supplier?.id;
const p = await call('POST', '/api/purchases', {
  cookie: admin,
  body: { supplier_id: supplierId, discount: 20, items: [{ product_id: pid, qty: 10, unit_cost: 10 }] }
});
const rec = await call('POST', `/api/purchases/${p.json?.purchase?.id}/receive`, { cookie: admin, body: {} });
log('C purchase 10 @ 10 with a 20 discount, received', {
  purchase: one(db, 'SELECT subtotal, discount, total, paid, remaining FROM purchases WHERE id = ?', p.json?.purchase?.id),
  product: one(db, 'SELECT stock_qty, cost_per_unit, avg_cost FROM products WHERE id = ?', pid),
  receive: rec.json
});

// D: partial receive, then cancel
const p2 = await call('POST', '/api/purchases', { cookie: admin, body: { supplier_id: supplierId, items: [{ product_id: pid, qty: 10, unit_cost: 10 }] } });
const p2id = p2.json?.purchase?.id;
const items = q(db, 'SELECT id, qty FROM purchase_items WHERE purchase_id = ?', p2id);
const partial = await call('POST', `/api/purchases/${p2id}/receive`, { cookie: admin, body: { items: [{ id: items[0].id, qty: 4 }] } });
const cancel = await call('POST', `/api/purchases/${p2id}/cancel`, { cookie: admin });
log('D receive 4 of 10, then try to cancel', {
  partial_status: partial.json?.status,
  received_qty: one(db, 'SELECT received_qty FROM purchase_items WHERE purchase_id = ?', p2id),
  cancel_status: cancel.status,
  purchase_status: one(db, 'SELECT status FROM purchases WHERE id = ?', p2id)
});

// E: override sale with zero stock, captured before the return
applySqlText(db, `UPDATE products SET stock_qty = 0 WHERE id = ${pid}`);
const ov = await call('POST', '/api/sales', { cookie: admin, body: { items: [{ type: 'item', product_id: pid, price: 50, qty: 5, unit: 'base' }], override: true, admin_password: 'adminpw' } });
const stockRightAfterSale = one(db, 'SELECT stock_qty FROM products WHERE id = ?', pid).stock_qty;
const ovItem = one(db, 'SELECT id FROM sale_items WHERE sale_id = ?', ov.json?.sale?.id).id;
await call('POST', '/api/returns', { cookie: admin, body: { sale_id: ov.json?.sale?.id, reason: 'إرجاع', items: [{ sale_item_id: ovItem, qty: 5 }] } });
log('E override sale of 5 on zero stock, then return all 5', {
  sale_status: ov.status,
  stock_right_after_sale: stockRightAfterSale,
  stock_after_return: one(db, 'SELECT stock_qty FROM products WHERE id = ?', pid).stock_qty,
  movement_net: one(db, 'SELECT SUM(qty) AS net FROM stock_movements WHERE product_id = ?', pid)
});

// F: login attempts are unlimited
let codes = [];
for (let i = 0; i < 12; i++) {
  const res = await call('POST', '/api/login', { body: { username: 'admin', password: 'nope' + i } });
  codes.push(res.status);
}
log('F twelve wrong passwords in a row', { codes });

// G: logout only navigates away
const before = one(db, 'SELECT count(*) AS n FROM sessions').n;
const out = await call('GET', '/login', { cookie: admin });
const after = one(db, 'SELECT count(*) AS n FROM sessions').n;
const stillValid = await call('GET', '/api/me', { cookie: admin });
log('G hitting the logout target', { sessions_before: before, sessions_after: after, login_page: out.status, session_still_valid: stillValid.status });
