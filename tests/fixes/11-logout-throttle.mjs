// Fix 11 — a real logout, and login throttling.
import { freshDb, addProduct, check, summary, q, one } from './h.mjs';
import { loginCookie } from '../lib.mjs';

const { db, call, cookie } = await freshDb('11');
check('logged in as admin', !!cookie, { cookie: !!cookie });

/* logout kills the session server-side */
const me1 = await call('GET', '/api/me', { cookie });
check('session works before logout', me1.status === 200, { status: me1.status });

const out = await call('POST', '/api/logout', { cookie });
check('logout answers 200', out.status === 200, { status: out.status });
const cleared = out.headers.get('set-cookie') || '';
check('logout clears the cookie', /misk_session=;/.test(cleared) && /Max-Age=0/.test(cleared), cleared);

const me2 = await call('GET', '/api/me', { cookie });
check('old cookie is dead after logout', me2.status === 401, { status: me2.status });

const token = (cookie || '').replace('misk_session=', '');
const rows = q(db, 'SELECT token FROM sessions WHERE token = ?', token);
check('that session row is deleted', rows.length === 0, { token: token.slice(0, 8), rows: rows.length });

const out2 = await call('POST', '/api/logout', {});
check('logout without a cookie is still 200', out2.status === 200, { status: out2.status });

/* throttling */
for (let i = 0; i < 5; i += 1) {
  const bad = await call('POST', '/api/login', { body: { username: 'admin', password: 'wrong' + i } });
  check(`wrong password ${i + 1} is 401`, bad.status === 401, { status: bad.status });
}
const sixth = await call('POST', '/api/login', { body: { username: 'admin', password: 'wrong-again' } });
check('sixth attempt is throttled (429)', sixth.status === 429, { status: sixth.status, body: sixth.json });
check('429 carries retry_after_seconds', Number(sixth.json?.retry_after_seconds) > 0, sixth.json);

const correctWhileThrottled = await call('POST', '/api/login', { body: { username: 'admin', password: 'admin' } });
check('the right password is also refused while throttled', correctWhileThrottled.status === 429, { status: correctWhileThrottled.status });

/* a success clears the counter */
db.db.prepare("DELETE FROM login_attempts").run();
const ok = await call('POST', '/api/login', { body: { username: 'admin', password: 'admin' } });
check('login works again', ok.status === 200, { status: ok.status });
const left = one(db, 'SELECT COUNT(*) AS n FROM login_attempts');
check('successful login clears the attempts', left.n === 0, left);

/* an unknown user is throttled the same way, no account disclosure */
for (let i = 0; i < 5; i += 1) {
  await call('POST', '/api/login', { body: { username: 'ghost', password: 'x' + i } });
}
const ghost = await call('POST', '/api/login', { body: { username: 'ghost', password: 'x' } });
check('unknown user is throttled too (429)', ghost.status === 429, { status: ghost.status });

summary('Fix 11 — logout and throttling');
