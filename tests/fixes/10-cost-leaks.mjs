// Fix 10 — a cashier must not receive cost or profit anywhere.
import { freshDb, addProduct, addCashier, check, summary, one, q } from './h.mjs';
import { loginCookie } from '../lib.mjs';

const { db, call, cookie } = await freshDb('10');

// قرار المنتج (2026-12-31): المرتجع الكاش بيطلب وردية مفتوحة زي المصروف الكاش.
await call('POST', '/api/shifts/open', { cookie, body: { opening_float: 0 } });
const P = addProduct(db, { name: 'عود', stock_qty: 10, cost_per_unit: 20, sale_price: 50 });

const sale = await call('POST', '/api/sales', {
  cookie, body: { items: [{ type: 'item', product_id: P, price: 50, qty: 2, unit: 'base' }] }
});
const saleId = sale.json?.sale?.id;
const item = one(db, 'SELECT id FROM sale_items WHERE sale_id = ?', saleId);
await call('POST', '/api/returns', {
  cookie, body: { sale_id: saleId, reason: 'عيب', items: [{ sale_item_id: item.id, qty: 1 }] }
});

const cashier = addCashier(db);
const login = await call('POST', '/api/login', { body: { username: cashier.username, password: cashier.password } });
const cashierCookie = loginCookie(cashier.username, cashier.password, login);
check('cashier can log in', login.status === 200 && !!cashierCookie, { status: login.status });

const state = await call('GET', '/api/state', { cookie: cashierCookie });
const st = state.json || {};
check('state ok', state.status === 200, { status: state.status });
check('no cost_per_unit on products', (st.products || []).every(p => p.cost_per_unit === undefined), (st.products || [])[0]);
check('no cost on sales_today', (st.sales_today || []).every(s => s.cost === undefined && s.profit === undefined), (st.sales_today || [])[0]);
check('no net in totals.today', st.totals?.today?.net === undefined, st.totals?.today);
check('cashier still sees the sale total', (st.sales_today || []).length > 0 && (st.sales_today || [])[0].total > 0, (st.sales_today || [])[0]);

const returns = await call('GET', '/api/returns', { cookie: cashierCookie });
const r0 = (returns.json?.returns || [])[0];
check('returns ok', returns.status === 200, { status: returns.status });
check('no cost on returns', r0 && r0.cost === undefined, r0);
check('no cost on return items', r0 && (r0.items || []).every(i => i.cost === undefined), r0?.items);

const adminState = await call('GET', '/api/state', { cookie });
check('manager still sees cost', (adminState.json?.sales_today || [])[0]?.cost !== undefined, (adminState.json?.sales_today || [])[0]);
const adminReturns = await call('GET', '/api/returns', { cookie });
check('manager still sees return cost', (adminReturns.json?.returns || [])[0]?.cost !== undefined, (adminReturns.json?.returns || [])[0]);

summary('Fix 10 — cost leaks');
