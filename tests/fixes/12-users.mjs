// Fix 12 — the shop can add a cashier and change passwords from the app.
import { freshDb, addProduct, addCashier, check, summary, one, q } from './h.mjs';
import { loginCookie } from '../lib.mjs';

const { db, call, cookie } = await freshDb('12');

/* create a cashier */
const made = await call('POST', '/api/users', {
  cookie, body: { username: 'sara', password: 'first-pass-1', role: 'cashier' }
});
check('manager can add a cashier', made.status === 200 && made.json?.user?.username === 'sara', { status: made.status, body: made.json });

const dup = await call('POST', '/api/users', {
  cookie, body: { username: 'SARA', password: 'another-pass', role: 'cashier' }
});
check('duplicate username is 409 (case-insensitive)', dup.status === 409, { status: dup.status, body: dup.json });

const short = await call('POST', '/api/users', {
  cookie, body: { username: 'omar', password: 'short', role: 'cashier' }
});
check('short password is 400', short.status === 400, { status: short.status });

const badRole = await call('POST', '/api/users', {
  cookie, body: { username: 'omar', password: 'long-enough-1', role: 'owner' }
});
check('unknown role is 400', badRole.status === 400, { status: badRole.status });

const login1 = await call('POST', '/api/login', { body: { username: 'sara', password: 'first-pass-1' } });
const saraCookie = loginCookie('sara', 'first-pass-1', login1);
check('the new cashier can sign in', login1.status === 200 && !!saraCookie, { status: login1.status });

/* a cashier cannot create users */
const denied = await call('POST', '/api/users', {
  cookie: saraCookie, body: { username: 'x', password: 'whatever-1', role: 'cashier' }
});
check('a cashier cannot create users', denied.status === 403, { status: denied.status });

/* change your own password */
const wrongCurrent = await call('POST', `/api/users/${made.json.user.id}/password`, {
  cookie: saraCookie, body: { new_password: 'second-pass-1', current_password: 'nope' }
});
check('wrong current password is 401', wrongCurrent.status === 401, { status: wrongCurrent.status });

const selfChange = await call('POST', `/api/users/${made.json.user.id}/password`, {
  cookie: saraCookie, body: { new_password: 'second-pass-1', current_password: 'first-pass-1' }
});
check('cashier changes own password', selfChange.status === 200, { status: selfChange.status, body: selfChange.json });

const stillIn = await call('GET', '/api/me', { cookie: saraCookie });
check('own session survives the password change', stillIn.status === 200, { status: stillIn.status });

const oldPass = await call('POST', '/api/login', { body: { username: 'sara', password: 'first-pass-1' } });
check('the old password no longer works', oldPass.status === 401, { status: oldPass.status });
const newPass = await call('POST', '/api/login', { body: { username: 'sara', password: 'second-pass-1' } });
check('the new password works', newPass.status === 200, { status: newPass.status });

/* a cashier cannot change someone else's password */
const other = await call('POST', '/api/users/1/password', {
  cookie: saraCookie, body: { new_password: 'hijack-pass-1' }
});
check('a cashier cannot change another account', other.status === 403, { status: other.status });

/* a manager reset drops that user's sessions */
const reset = await call('POST', `/api/users/${made.json.user.id}/password`, {
  cookie, body: { new_password: 'third-pass-1' }
});
check('manager resets a password', reset.status === 200, { status: reset.status });
const saraSessions = q(db, 'SELECT token FROM sessions WHERE user_id = ?', made.json.user.id);
check('reset killed that user\'s sessions', saraSessions.length === 0, saraSessions.length);

/* the last manager cannot be deactivated, and nobody can deactivate themselves */
const selfOff = await call('POST', '/api/users/1/active', { cookie, body: { active: false } });
check('cannot deactivate yourself', selfOff.status === 409, { status: selfOff.status, body: selfOff.json });

const users = await call('GET', '/api/users', { cookie });
check('user list carries active', (users.json?.users || []).every(u => 'active' in u), (users.json?.users || [])[0]);

/* a second manager, then the first can be deactivated by them */
const m2 = await call('POST', '/api/users', { cookie, body: { username: 'hassan', password: 'manager-pass-1', role: 'manager' } });
check('manager can add a second manager', m2.status === 200, { status: m2.status });
const login2 = await call('POST', '/api/login', { body: { username: 'hassan', password: 'manager-pass-1' } });
const m2Cookie = loginCookie('hassan', 'manager-pass-1', login2);

/* A7: a new account is created flagged, and the flag blocks every route but its
   own password change — so hassan sets his own password before he can manage. */
const hassanBlocked = await call('GET', '/api/users', { cookie: m2Cookie });
check('a new manager is held at the password change',
  hassanBlocked.status === 403 && hassanBlocked.json?.error === 'must_change_password',
  { status: hassanBlocked.status, body: hassanBlocked.json });
const hassanOwn = await call('POST', `/api/users/${m2.json.user.id}/password`, {
  cookie: m2Cookie, body: { new_password: 'manager-real-1' }
});
check('the new manager sets his own password', hassanOwn.status === 200, { status: hassanOwn.status });

const off = await call('POST', '/api/users/1/active', { cookie: m2Cookie, body: { active: false } });
check('a manager can deactivate the other manager', off.status === 200, { status: off.status });
const adminLogin = await call('POST', '/api/login', { body: { username: 'admin', password: 'admin' } });
check('the deactivated account cannot sign in', adminLogin.status === 401, { status: adminLogin.status });
const lastManager = await call('POST', '/api/users/1/active', { cookie: m2Cookie, body: { active: true } });
check('reactivated', lastManager.status === 200, { status: lastManager.status });

summary('Fix 12 — users and passwords');
