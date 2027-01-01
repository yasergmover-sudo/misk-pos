/* Migrations for the local database.

   The Cloudflare database was built by `wrangler d1 migrations apply`, which
   records what it ran. Locally the same job is done here: on a brand-new file the
   base schema.sql is executed, then every migration in server/migrations runs
   once, in filename order, and is recorded in schema_migrations.

   Two rules keep a fresh install identical to the deployed database:

   1. SUPERSEDED lists migrations whose net effect schema.sql already carries but
      which would *rebuild* a table into an older shape if replayed. 002 rebuilds
      stock_movements without expiry_date; replaying it on a fresh install
      silently loses that column (the shipped test harness does exactly this,
      because it swallows migration errors).
   2. A migration that fails with "duplicate column name" or "already exists" is
      recorded as absorbed: schema.sql is newer than that migration, so its
      change is already in place. Anything else is a real error and stops start-up. */
import fs from 'node:fs';
import path from 'node:path';

const SUPERSEDED = new Map([
  ['002-returns-e06e65d8.sql', 'rebuilds stock_movements to an older shape (no expiry_date); schema.sql already carries the later shape']
]);

const ABSORBED = /duplicate column name|already exists/i;
const nowIso = () => new Date().toISOString();

export function runMigrations(db, { root, log = () => {} } = {}) {
  const raw = db.db;
  const migrationsDir = path.join(root, 'server', 'migrations');
  const schemaFile = path.join(root, 'schema.sql');

  raw.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL,
      status TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT ''
    )
  `);

  const fresh = !raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'products'")
    .get();

  if (fresh) {
    raw.exec(fs.readFileSync(schemaFile, 'utf8'));
    log('[db] base schema applied from schema.sql');
  }

  const done = new Set(raw.prepare('SELECT name FROM schema_migrations').all().map(row => row.name));
  const files = fs.readdirSync(migrationsDir).filter(name => name.endsWith('.sql')).sort();
  const record = raw.prepare('INSERT INTO schema_migrations (name, applied_at, status, note) VALUES (?, ?, ?, ?)');

  const summary = { fresh, applied: [], absorbed: [], superseded: [], already: done.size };

  for (const name of files) {
    if (done.has(name)) continue;

    if (SUPERSEDED.has(name)) {
      record.run(name, nowIso(), 'superseded', SUPERSEDED.get(name));
      summary.superseded.push(name);
      continue;
    }

    const sql = fs.readFileSync(path.join(migrationsDir, name), 'utf8');

    raw.exec('BEGIN');
    try {
      raw.exec(sql);
      raw.exec('COMMIT');
      record.run(name, nowIso(), 'applied', '');
      summary.applied.push(name);
    } catch (error) {
      raw.exec('ROLLBACK');
      if (ABSORBED.test(String(error.message))) {
        record.run(name, nowIso(), 'absorbed', String(error.message));
        summary.absorbed.push(`${name} (${error.message})`);
        continue;
      }
      throw new Error(`migration ${name} failed: ${error.message}`);
    }
  }

  return summary;
}
