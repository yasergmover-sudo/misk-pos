// Fix 13 — schema.sql must describe the database the app actually runs on:
// a fresh environment built from it must be able to log in and sell.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadWorker, applySqlFile, hashPassword, loginCookie } from '../lib.mjs';
import { check, summary, q, one } from './h.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const SCHEMA = process.env.SCHEMA_SQL || path.join(ROOT, 'schema.sql');
const DUMP = process.env.MISK_PROD_DUMP || path.join(ROOT, 'prod/misk-prod-backup.sql');

/* 1. object-for-object against the migrated production schema */
function objects(file, migrations) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(fs.readFileSync(DUMP, 'utf8'));
  for (const m of migrations) {
    db.exec(fs.readFileSync(path.join(ROOT, 'server/migrations', m), 'utf8'));
  }
  const rows = db.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all();
  db.close();
  return rows.map(r => `${r.type} ${r.name}`);
}

const migrated = objects(':memory:', [
  '008-users-da50bda9.sql', '009-images-1af83809.sql',
  '011-refunds.sql', '012-login-attempts.sql', '013-approvals.sql',
  '014-stock-indexes.sql', '015-must-change-password.sql', '016-shifts.sql', '017-sale-fields.sql',
  '018-invoice-no.sql', '019-stock-expiry-tester.sql', '020-stock-movement-user.sql',
  '021-stock-categories.sql', '022-stock-operation-requests.sql',
  '023-product-identifiers.sql', '024-sale-line-discounts.sql', '025-saved-blends.sql', '026-roles.sql', '027-supplier-payments.sql', '028-expense-payment.sql',
  '029-notifications.sql',
  '030-payment-status.sql'
]);

const fresh = new DatabaseSync(':memory:');
fresh.exec('PRAGMA foreign_keys = ON;');
fresh.exec(fs.readFileSync(SCHEMA, 'utf8'));
const freshObjects = fresh.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all()
  .map(r => `${r.type} ${r.name}`);
fresh.close();

// The live database never received these two indexes; the base schema defines them and
// migration 013 adds them to production, so schema.sql must keep them.
const INTENTIONAL = [
  'index idx_stock_movements_product',
  'index idx_stock_movements_reference',
  // 018 gives a sale a real invoice number; the unique index belongs to the base
  // schema so a fresh install has it too, and production gets it from the migration.
  'index idx_sales_invoice_no'
];

const missing = migrated.filter(o => !freshObjects.includes(o));
const extra = freshObjects.filter(o => !migrated.includes(o) && !INTENTIONAL.includes(o));
check('schema.sql has every object the migrated database has', missing.length === 0, missing);
check('schema.sql invents nothing beyond the base schema', extra.length === 0, extra);
check('the two intentional stock indexes are present',
  INTENTIONAL.every(o => freshObjects.includes(o)),
  INTENTIONAL.filter(o => !freshObjects.includes(o)));

/* 2. a fresh environment built only from schema.sql can log in and sell */
const DB = '/tmp/misk-fix-schema13.sqlite';
try { fs.unlinkSync(DB); } catch {}
const { db, call } = await loadWorker(DB);
db.db.exec(fs.readFileSync(SCHEMA, 'utf8'));

const login = await call('POST', '/api/login', { body: { username: 'admin', password: 'admin' } });
const cookie = loginCookie('admin', 'admin', login);
check('a fresh install can log in', login.status === 200 && !!cookie, { status: login.status });

/* A7: a fresh install must not keep the shipped credential, so the seeded admin
   is blocked on everything but the password change until it sets its own. */
const blocked = await call('GET', '/api/state', { cookie });
check('a fresh install blocks the default credential',
  blocked.status === 403 && blocked.json?.error === 'must_change_password',
  { status: blocked.status, body: blocked.json });

const changed = await call('POST', `/api/users/${login.json.user.id}/password`, {
  cookie, body: { new_password: 'a-real-password-1' }
});
check('the fresh install accepts its own password', changed.status === 200, { status: changed.status });

const state = await call('GET', '/api/state', { cookie });
check('a fresh install serves /api/state', state.status === 200, { status: state.status });

const created = await call('POST', '/api/state', {
  cookie,
  body: {
    settings: { shop_name: 'مسك' },
    products: [{ name: 'عود', kind: 'resale', unit: 'قطعة', stock_qty: 5, cost_per_unit: 10, sale_price: 20, size_ml: null, category: '', min_qty: 0, pack_unit: '', pack_factor: 0, pack_price: 0, allow_pack_break: 0 }]
  }
});
check('a fresh install can create a product', created.status === 200, { status: created.status, body: created.json });

const product = one(db, "SELECT id FROM products WHERE name = 'عود'");
const sale = await call('POST', '/api/sales', {
  cookie, body: { items: [{ type: 'item', product_id: product.id, price: 20, qty: 2, unit: 'base' }] }
});
check('a fresh install can sell', sale.status === 200, { status: sale.status, body: sale.json });

const report = await call('GET', '/api/reports', { cookie });
check('a fresh install can report', report.status === 200, { status: report.status });

summary('Fix 13 — schema.sql');
