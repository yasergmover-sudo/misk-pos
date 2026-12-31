// Audit finding A4 — a payment must not overwrite a change made by another device
// between the read and the write. The emulator cannot interleave two requests
// honestly, so the test changes the row behind the handler's back instead.
import { freshDb, addProduct, addCustomer, check, summary, one, q } from './h.mjs';

function armBehindTheBack(db, times, amount = 10) {
  const original = db.prepare.bind(db);
  let left = times;

  function trap(stmt) {
    const bind = stmt.bind.bind(stmt);
    stmt.bind = (...args) => trap(bind(...args));
    const first = stmt.first.bind(stmt);
    stmt.first = async (...args) => {
      const row = await first(...args);
      if (row && row.id && left > 0) {
        left -= 1;
        db.db.prepare(
          'UPDATE sales SET paid = paid + ?, remaining = remaining - ? WHERE id = ?'
        ).run(amount, amount, row.id);
      }
      return row;
    };
    return stmt;
  }

  db.prepare = (sql) => {
    const stmt = original(sql);
    return /SELECT id, total, paid, remaining, customer_id/.test(sql) ? trap(stmt) : stmt;
  };
  return () => { db.prepare = original; };
}

/* case A: the row moves once — the retry must see the new state and refuse the over-payment */
{
  const { db, call, cookie } = await freshDb('16a');
  const P = addProduct(db, { name: 'عود', stock_qty: 10, cost_per_unit: 10, sale_price: 20 });
  const C = addCustomer(db, 'أحمد');
  const sale = await call('POST', '/api/sales', {
    cookie, body: { customer_id: C, paid: 40, items: [{ type: 'item', product_id: P, price: 20, qty: 5, unit: 'base' }] }
  });
  const id = sale.json.sale.id;

  const restore = armBehindTheBack(db, 1, 10);
  const pay = await call('POST', `/api/sales/${id}/pay`, { cookie, body: { amount: 60, method: 'cash' } });
  restore();

  const after = one(db, 'SELECT paid, remaining FROM sales WHERE id = ?', id);
  check('the second device\'s payment is not overwritten', after.paid === 50, after);
  check('the request is refused instead of over-paying (400 or 409)', [400, 409].includes(pay.status), { status: pay.status, body: pay.json });
  const rows = q(db, 'SELECT amount FROM customer_payments WHERE sale_id = ? ORDER BY id', id);
  check('no phantom payment row was written', rows.length === 1, rows);
}

/* case B: the row keeps moving — the handler must give up with a clear conflict, not write */
{
  const { db, call, cookie } = await freshDb('16b');
  const P = addProduct(db, { name: 'عود', stock_qty: 10, cost_per_unit: 10, sale_price: 20 });
  const C = addCustomer(db, 'سارة');
  const sale = await call('POST', '/api/sales', {
    cookie, body: { customer_id: C, paid: 0, items: [{ type: 'item', product_id: P, price: 20, qty: 5, unit: 'base' }] }
  });
  const id = sale.json.sale.id;

  const restore = armBehindTheBack(db, 99, 1);
  const pay = await call('POST', `/api/sales/${id}/pay`, { cookie, body: { amount: 20, method: 'cash' } });
  restore();

  check('a moving row ends in a conflict, not a silent write', pay.status === 409, { status: pay.status, body: pay.json });
  const after = one(db, 'SELECT paid FROM sales WHERE id = ?', id);
  const rows = q(db, 'SELECT amount FROM customer_payments WHERE sale_id = ?', id);
  check('nothing was written by the refused request', rows.length === 0, { rows, paid: after.paid });
}

summary('Audit A4 — payment guard');
