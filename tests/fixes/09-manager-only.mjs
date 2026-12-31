// Fix 09 — a cashier must not rewrite inventory, expenses or customers.
import { freshDb, addProduct, addCashier, addCustomer, check, summary, one, q } from './h.mjs';
import { loginCookie } from '../lib.mjs';

const { db, call, cookie } = await freshDb('09');
const P = addProduct(db, { name: 'عود', stock_qty: 10, cost_per_unit: 10, sale_price: 20 });
const C = addCustomer(db, 'عميل');

const cashier = addCashier(db);
const login = await call('POST', '/api/login', { body: { username: cashier.username, password: cashier.password } });
const cc = loginCookie(cashier.username, cashier.password, login);
check('cashier logged in', login.status === 200 && !!cc, { status: login.status });

const status = await call('POST', `/api/products/${P}/status`, { cookie: cc, body: { active: false } });
check('cashier cannot stop a product', status.status === 403, { status: status.status });

// الكاشير بيضيف مصروف (قرار صاحب المحل): الكاش محتاج وردية مفتوحة، والتحويل يعدّي.
const expense = await call('POST', '/api/expenses', { cookie: cc, body: { category: 'أخرى', amount: 50, note: 'x', payment_method: 'cash' } });
check('cashier cash expense without an open shift is refused', expense.status === 409 && expense.json?.error === 'no_open_shift', { status: expense.status, body: expense.json });
const transferExpense = await call('POST', '/api/expenses', { cookie: cc, body: { category: 'أخرى', amount: 50, note: 'x', payment_method: 'transfer' } });
check('cashier can add a transfer expense', transferExpense.status === 200, { status: transferExpense.status, body: transferExpense.json });
const cashierDelete = await call('DELETE', `/api/expenses/${transferExpense.json?.expense?.id}`, { cookie: cc });
check('cashier still cannot delete an expense', cashierDelete.status === 403, { status: cashierDelete.status });

const newCustomer = await call('POST', '/api/customers', { cookie: cc, body: { name: 'حد', phone: '' } });
check('cashier cannot add a customer', newCustomer.status === 403, { status: newCustomer.status });

const editCustomer = await call('PUT', `/api/customers/${C}`, { cookie: cc, body: { name: 'تعديل', phone: '', note: '' } });
check('cashier cannot edit a customer', editCustomer.status === 403, { status: editCustomer.status });

const delCustomer = await call('DELETE', `/api/customers/${C}`, { cookie: cc });
check('cashier cannot delete a customer', delCustomer.status === 403, { status: delCustomer.status });

const stockIn = await call('POST', `/api/products/${P}/stock-in`, { cookie: cc, body: { qty: 3, unit_cost: 10 , idempotency_key: 'test-key-1' } });
check('cashier may still record stock-in', stockIn.status === 200, { status: stockIn.status, body: stockIn.json });

/* the manager can do all of it */
const mStatus = await call('POST', `/api/products/${P}/status`, { cookie, body: { active: false , idempotency_key: 'test-key-2' } });
check('manager can stop a product', mStatus.status === 200, { status: mStatus.status });
// المصروف الكاش محتاج وردية مفتوحة (028)؛ التحويل مش محتاج.
const mExpenseNoShift = await call('POST', '/api/expenses', { cookie, body: { category: 'أخرى', amount: 50, note: 'x', payment_method: 'cash' } });
check('manager cash expense without an open shift is refused', mExpenseNoShift.status === 409, { status: mExpenseNoShift.status });
const mExpense = await call('POST', '/api/expenses', { cookie, body: { category: 'أخرى', amount: 50, note: 'x', payment_method: 'transfer' } });
check('manager can add an expense', mExpense.status === 200, { status: mExpense.status });
const mCustomer = await call('POST', '/api/customers', { cookie, body: { name: 'جديد', phone: '' } });
check('manager can add a customer', mCustomer.status === 200, { status: mCustomer.status });
const mEdit = await call('PUT', `/api/customers/${C}`, { cookie, body: { name: 'تعديل', phone: '', note: '' } });
check('manager can edit a customer', mEdit.status === 200, { status: mEdit.status });
const mDel = await call('DELETE', `/api/customers/${C}`, { cookie });
check('manager can delete a customer', mDel.status === 200, { status: mDel.status });

summary('Fix 09 — manager-only routes');
