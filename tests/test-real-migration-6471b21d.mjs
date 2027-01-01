// Real-dump migration test: production export -> 008 + 009.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { loadWorker, applySqlFile, q, one, loginCookie, log } from './lib.mjs';

const DB = '/tmp/misk-review-prod.sqlite';
try { fs.unlinkSync(DB); } catch {}

// Build from the real export.
const sql = fs.readFileSync('/workspace/misk-fix/prod/misk-prod-backup.sql', 'utf8');
const { db, call } = await loadWorker(DB);
db.db.exec(sql);

log('before: tables', q(db, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map(r => r.name));
log('before: sessions', q(db, 'SELECT count(*) AS n FROM sessions'));
log('before: settings keys', q(db, 'SELECT key, length(value) AS len FROM settings ORDER BY key'));
log('before: expense_categories', q(db, 'SELECT count(*) AS n FROM expense_categories'));

// hash sanity without printing it
const settingsHash = one(db, "SELECT value FROM settings WHERE key='admin_password_hash'").value;
const parts = settingsHash.split('$');
log('before: admin hash shape', {
  parts: parts.length,
  algo: parts[0],
  iterations: Number(parts[1]),
  salt_bytes: Buffer.from(parts[2], 'base64').length,
  hash_bytes: Buffer.from(parts[3], 'base64').length
});

// Apply the release migrations.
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

log('after: users', q(db, "SELECT id, username, role, active, length(password_hash) AS hashlen, password_hash = (SELECT value FROM settings WHERE key='admin_password_hash') AS hash_equals_settings FROM users"));
log('after: sessions', q(db, 'SELECT user_id IS NULL AS user_id_null, count(*) AS n FROM sessions GROUP BY 1'));
log('after: products columns', q(db, "PRAGMA table_info(products)").map(r => r.name));
log('after: new tables', q(db, "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('users','product_images')"));

// Old sessions must now be rejected.
const token = one(db, 'SELECT token FROM sessions LIMIT 1').token;
const oldSession = await call('GET', '/api/state', { cookie: `misk_session=${token}` });
log('old production session cookie on /api/state', { status: oldSession.status, body: oldSession.json });

// Login with the seeded credential: we cannot know the real password, so prove the
// path with a copy of the row whose password we control, then restore.
const knownHash = (() => {
  const salt = crypto.randomBytes(16);
  const dk = crypto.pbkdf2Sync('admin', salt, 100000, 64, 'sha256');
  return `pbkdf2$100000$${salt.toString('base64')}$${dk.toString('base64')}`;
})();
db.db.exec(`UPDATE users SET password_hash='${knownHash}', must_change_password=0 WHERE username='admin'`);
const ok = await call('POST', '/api/login', { body: { username: 'admin', password: 'admin' } });
log('login as the seeded admin (password substituted for the test)', { status: ok.status, body: ok.json });
db.db.exec(`UPDATE users SET password_hash='${settingsHash}' WHERE username='admin'`);
const restored = await call('POST', '/api/login', { body: { username: 'admin', password: 'admin' } });
log('login again once the real hash is back (expected 401: wrong password)', { status: restored.status });

// What the shop sees on an empty database.
const cookie = loginCookie('admin', 'admin', ok);
db.db.exec(`UPDATE users SET password_hash='${knownHash}', must_change_password=0 WHERE username='admin'`);
const c2 = loginCookie('admin', 'admin', await call('POST', '/api/login', { body: { username: 'admin', password: 'admin' } }));
const state = await call('GET', '/api/state', { cookie: c2 });
log('/api/state on the empty shop', {
  status: state.status,
  products: state.json?.products?.length,
  customers: state.json?.customers?.length,
  days: state.json?.days?.length,
  totals: state.json?.totals
});
const reports = await call('GET', '/api/reports', { cookie: c2 });
log('/api/reports on the empty shop', { status: reports.status, today: reports.json?.today_totals, stock: reports.json?.stock, by_day: reports.json?.by_day?.length });
const sales = await call('GET', '/api/sales?limit=20', { cookie: c2 });
const rets = await call('GET', '/api/returns?limit=20', { cookie: c2 });
const purs = await call('GET', '/api/purchases?limit=20', { cookie: c2 });
const custs = await call('GET', '/api/customers', { cookie: c2 });
log('empty-shop lists', { sales: sales.status, returns: rets.status, purchases: purs.status, customers: custs.status });

// restore
db.db.exec(`UPDATE users SET password_hash='${settingsHash}' WHERE username='admin'`);
