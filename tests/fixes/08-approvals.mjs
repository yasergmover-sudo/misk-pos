// Fix 08 — a cashier may receive stock, but a balance change needs a manager
// approval that is single-use and bound to that product.
import { freshDb, addProduct, addCashier, check, summary, one, q } from './h.mjs';
import { loginCookie } from '../lib.mjs';

const { db, call, cookie } = await freshDb('08');
const A = addProduct(db, { name: 'أ', stock_qty: 10, cost_per_unit: 10, sale_price: 20 });
const B = addProduct(db, { name: 'ب', stock_qty: 10, cost_per_unit: 10, sale_price: 20 });

const cashier = addCashier(db);
const login = await call('POST', '/api/login', { body: { username: cashier.username, password: cashier.password } });
const cc = loginCookie(cashier.username, cashier.password, login);
check('cashier logged in', login.status === 200 && !!cc, { status: login.status });

/* stock-in stays open to a cashier */
const stockIn = await call('POST', `/api/products/${A}/stock-in`, {
  cookie: cc, body: { qty: 5, unit_cost: 10 , idempotency_key: 'test-key-1' }
});
check('cashier may record stock-in', stockIn.status === 200, { status: stockIn.status, body: stockIn.json });

/* adjust without an approval is refused */
const plain = await call('POST', `/api/products/${A}/adjust`, {
  cookie: cc, body: { reason: 'جرد', delta: -2 , idempotency_key: 'test-key-2' }
});
check('cashier adjust without approval is 403', plain.status === 403, { status: plain.status, body: plain.json });

/* wrong manager password */
const bad = await call('POST', '/api/approvals', {
  cookie: cc, body: { password: 'nope', purpose: 'stock_adjust', target: `product:${A}` }
});
check('wrong approval password is 401', bad.status === 401, { status: bad.status });

/* the manager's password mints a token */
const ok = await call('POST', '/api/approvals', {
  cookie: cc, body: { password: 'admin', purpose: 'stock_adjust', target: `product:${A}` }
});
const token = ok.json?.token;
check('approval minted', ok.status === 200 && typeof token === 'string' && token.length > 10, ok.json);

/* a token for one product must not work on another */
const wrongProduct = await call('POST', `/api/products/${B}/adjust`, {
  cookie: cc, body: { reason: 'جرد', delta: -1, approval_token: token , idempotency_key: 'adj-1' }
});
check('approval is bound to its product (403 on another)', wrongProduct.status === 403, { status: wrongProduct.status });

/* the right product goes through and is logged */
const adj = await call('POST', `/api/products/${A}/adjust`, {
  cookie: cc, body: { reason: 'جرد', delta: -2, approval_token: token , idempotency_key: 'adj-2' }
});
check('cashier adjust with approval is 200', adj.status === 200, { status: adj.status, body: adj.json });
check('response marks the cashier approval', adj.json?.approved_by_cashier === true, adj.json);

const mv = one(db, "SELECT qty, note FROM stock_movements WHERE product_id = ? AND movement_type = 'adjustment' ORDER BY id DESC LIMIT 1", A);
check('movement recorded with the approval in the note',
  mv && mv.qty === -2 && /بموافقة المدير/.test(mv.note), mv);

const used = one(db, 'SELECT used_at FROM approvals WHERE token = ?', token);
check('approval marked used', !!used?.used_at, used);

/* the same token must not work twice */
const again = await call('POST', `/api/products/${A}/adjust`, {
  cookie: cc, body: { reason: 'جرد تاني', delta: -1, approval_token: token , idempotency_key: 'adj-3' }
});
check('approval cannot be reused (403)', again.status === 403, { status: again.status });

/* a manager needs no approval */
const mgr = await call('POST', `/api/products/${B}/adjust`, {
  cookie, body: { reason: 'جرد', delta: -1 , idempotency_key: 'adj-4' }
});
check('manager adjusts without approval', mgr.status === 200, { status: mgr.status });
check('manager note has no approval marker',
  !/بموافقة المدير/.test(one(db, "SELECT note FROM stock_movements WHERE product_id = ? ORDER BY id DESC LIMIT 1", B).note), null);

summary('Fix 08 — stock adjustment approvals');
