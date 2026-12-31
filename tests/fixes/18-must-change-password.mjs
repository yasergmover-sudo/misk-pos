// A7 — a fresh install must not keep the shipped credential. The seeded admin is
// flagged, the flag is reported at login and on /api/me, and changing the password
// clears it. Users created by a manager start flagged too.
import { freshDb, addProduct, check, summary, one, q } from './h.mjs';
import { loginCookie, hashPassword } from '../lib.mjs';

const { db, call } = await freshDb('18', { keepDefaultFlag: true });

const col = q(db, 'PRAGMA table_info(users)').map(r => r.name);
check('users has must_change_password', col.includes('must_change_password'), col);

/* the seeded admin still on the default hash is flagged */
const seeded = one(db, "SELECT id, must_change_password FROM users WHERE username = 'admin'");
check('the seeded admin is flagged', seeded.must_change_password === 1, seeded);

const login = await call('POST', '/api/login', { body: { username: 'admin', password: 'admin' } });
check('login works', login.status === 200, { status: login.status });
check('login reports the flag', login.json?.user?.must_change_password === 1, login.json?.user);

const cookie = loginCookie('admin', 'admin', login);
const me = await call('GET', '/api/me', { cookie });
check('/api/me reports the flag', me.json?.user?.must_change_password === 1, me.json?.user);

/* changing the password clears it */
const changed = await call('POST', `/api/users/${seeded.id}/password`, {
  cookie, body: { new_password: 'a-real-password-1' }
});
check('password change accepted', changed.status === 200, { status: changed.status, body: changed.json });

const after = one(db, 'SELECT must_change_password FROM users WHERE id = ?', seeded.id);
check('the flag is cleared', after.must_change_password === 0, after);

const relogin = await call('POST', '/api/login', { body: { username: 'admin', password: 'a-real-password-1' } });
check('login after the change reports no flag', relogin.json?.user?.must_change_password === 0, relogin.json?.user);

/* a cashier created by the manager starts flagged */
const cookie2 = loginCookie('admin', 'a-real-password-1', relogin);
const created = await call('POST', '/api/users', {
  cookie: cookie2, body: { username: 'sara', password: 'temp-pass-1', role: 'cashier' }
});
check('cashier created', created.status === 200, { status: created.status, body: created.json });

const cashierLogin = await call('POST', '/api/login', { body: { username: 'sara', password: 'temp-pass-1' } });
check('a new cashier is flagged on first sign-in', cashierLogin.json?.user?.must_change_password === 1, cashierLogin.json?.user);

/* A7e: a manager handing somebody a temporary password must force a change too,
   otherwise the flag only protects the seeded account. */
const saraId = created.json.user.id;
const reset = await call('POST', `/api/users/${saraId}/password`, {
  cookie: cookie2, body: { new_password: 'manager-chosen-1' }
});
check('a manager can reset a cashier password', reset.status === 200, { status: reset.status });
const afterReset = await call('POST', '/api/login', { body: { username: 'sara', password: 'manager-chosen-1' } });
check('a manager-chosen password still forces a change',
  afterReset.json?.user?.must_change_password === 1, afterReset.json?.user);

const saraCookie = loginCookie('sara', 'manager-chosen-1', afterReset);
const saraOwn = await call('POST', `/api/users/${saraId}/password`, {
  cookie: saraCookie, body: { new_password: 'sara-own-pass-1', current_password: 'manager-chosen-1' }
});
check('the cashier can then set their own password', saraOwn.status === 200, { status: saraOwn.status });
const saraAfter = await call('POST', '/api/login', { body: { username: 'sara', password: 'sara-own-pass-1' } });
check('after choosing their own password the flag is clear',
  saraAfter.json?.user?.must_change_password === 0, saraAfter.json?.user);

summary('A7 — must change password');
