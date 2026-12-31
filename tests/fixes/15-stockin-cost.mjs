// Audit finding A3 — a cashier may receive goods, but must never move a cost.
// Rule from the owner: the cost field is not accepted from a cashier; the movement is
// written at the current average cost and flagged for the manager to confirm.
import { freshDb, addProduct, addCashier, check, summary, one, q } from './h.mjs';
import { loginCookie } from '../lib.mjs';

const { db, call, cookie } = await freshDb('15');
const P = addProduct(db, { name: 'عود', stock_qty: 10, cost_per_unit: 40, sale_price: 90 });
db.db.prepare('UPDATE products SET avg_cost = 40, last_cost = 40 WHERE id = ?').run(P);

const cashier = addCashier(db);
const login = await call('POST', '/api/login', { body: { username: cashier.username, password: cashier.password } });
const cc = loginCookie(cashier.username, cashier.password, login);

const before = one(db, 'SELECT cost_per_unit, avg_cost, last_cost FROM products WHERE id = ?', P);

/* a cashier tries to set a cost while receiving goods */
const res = await call('POST', `/api/products/${P}/stock-in`, {
  cookie: cc, body: { qty: 5, unit_cost: 99 , idempotency_key: 'test-key-1' }
});
check('cashier stock-in is accepted', res.status === 200, { status: res.status, body: res.json });

const after = one(db, 'SELECT stock_qty, cost_per_unit, avg_cost, last_cost FROM products WHERE id = ?', P);
check('stock went up by 5', after.stock_qty === 15, after);
check('cost_per_unit untouched', after.cost_per_unit === before.cost_per_unit, after);
check('avg_cost untouched (byte-identical)', after.avg_cost === before.avg_cost, { before, after });
check('last_cost untouched', after.last_cost === before.last_cost, { before, after });

const mv = one(db, "SELECT qty, unit_cost, note FROM stock_movements WHERE product_id = ? AND movement_type = 'stock_in' ORDER BY id DESC LIMIT 1", P);
check('movement recorded at the current average cost', mv?.unit_cost === 40, mv);
check('movement is flagged as awaiting cost confirmation', /تكلفة/.test(mv?.note || ''), mv);

/* the manager can still set the real cost, and their own stock-in does move the average */
const mgr = await call('POST', `/api/products/${P}/stock-in`, {
  cookie, body: { qty: 5, unit_cost: 50 , idempotency_key: 'test-key-2' }
});
check('manager stock-in accepted', mgr.status === 200, { status: mgr.status });
const m = one(db, 'SELECT stock_qty, avg_cost FROM products WHERE id = ?', P);
check('manager stock-in moves the weighted average to 42.5', m.avg_cost === 42.5, m);
const mmv = one(db, "SELECT unit_cost, note FROM stock_movements WHERE product_id = ? AND movement_type = 'stock_in' ORDER BY id DESC LIMIT 1", P);
check('manager movement is not flagged', !/تكلفة/.test(mmv?.note || ''), mmv);

summary('Audit A3 — cashier stock-in cost');
