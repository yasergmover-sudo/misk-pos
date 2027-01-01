#!/usr/bin/env node
/* Misk POS — local server.

   Runs the unchanged Cloudflare worker on this machine: node:http bound to
   127.0.0.1, better-sqlite3 in place of D1, public/ in place of the assets
   binding. Written for Node 16 semantics (Electron 22 / Windows 7) and also
   runs on modern Node.

   Flags:
     --port N          fixed port (default 7317; 0 = pick a free one)
     --data-dir PATH   where the database lives (default: per-user data dir)
     --db PATH         exact database file (overrides --data-dir)
     --no-migrate      skip the migration runner (the test harness builds its own database)
     --no-bootstrap    skip creating the first manager account */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { installGlobals } from './runtime.mjs';
import { APP_ROOT, HOST, port as resolvePort, dataDir, dbFile, publicDir } from './config.mjs';
import { D1Database } from './d1.mjs';
import { createAssets } from './assets.mjs';
import { createCache } from './cache.mjs';
import { runMigrations } from './migrate.mjs';
import { ensureFirstAdmin, DEFAULT_FIRST_RUN_PASSWORD } from './bootstrap.mjs';
import { toRequest, writeResponse } from './bridge.mjs';

const globalsInstalled = installGlobals();

function flag(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? null : process.argv[index + 1] ?? null;
}

const has = name => process.argv.includes(`--${name}`);

const startedAt = Date.now();
const port = Number(flag('port') ?? resolvePort());
const dir = flag('data-dir') ? path.resolve(flag('data-dir')) : dataDir();
const file = flag('db') ? path.resolve(flag('db')) : dbFile(dir);

fs.mkdirSync(path.dirname(file), { recursive: true });

const db = new D1Database(file);

const migrations = has('no-migrate')
  ? null
  : runMigrations(db, { root: APP_ROOT, log: message => console.log(message) });

let firstAdmin = has('no-bootstrap')
  ? null
  : ensureFirstAdmin(db, { password: process.env.MISK_FIRST_RUN_PASSWORD || DEFAULT_FIRST_RUN_PASSWORD });

/* A brand-new database already carries the manager account: schema.sql inserts it
   (admin, password admin, must_change_password = 1). Report it once so the shop
   knows what to sign in with. */
if (!firstAdmin && migrations && migrations.fresh) {
  const row = db.db.prepare('SELECT username FROM users ORDER BY id LIMIT 1').get();
  if (row) firstAdmin = { username: row.username, password: DEFAULT_FIRST_RUN_PASSWORD, fromSchema: true };
}

/* The worker reads caches.default; there is no edge cache here, only this process. */
if (!globalThis.caches) globalThis.caches = createCache();

const env = {
  DB: db,
  ASSETS: createAssets(publicDir()),
  ADMIN_USERNAME: process.env.ADMIN_USERNAME || '',
  ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH || ''
};

const worker = (await import(pathToFileURL(path.join(APP_ROOT, 'server', 'worker.js')).href)).default;

/* Orphan guard: when the desktop shell dies (crash, kill, Task Manager) its end
   of this pipe closes, and the server goes with it instead of holding the database. */
if (process.env.MISK_PARENT_WATCH === '1') {
  process.stdin.resume();
  process.stdin.on('end', () => shutdown('parent closed'));
  process.stdin.on('close', () => shutdown('parent closed'));
}

const server = http.createServer(async (req, res) => {
  try {
    const request = await toRequest(req, { fallbackHost: `${HOST}:${server.address().port}` });
    const response = await worker.fetch(request, env);
    await writeResponse(res, response, request.method);
  } catch (error) {
    console.error('[misk] request failed:', error);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify({ error: 'server_error' }));
  }
});

server.on('error', error => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[misk] port ${port} is already in use. Another copy of the program may be running.`);
  } else {
    console.error('[misk] server error:', error);
  }
  process.exit(1);
});

server.listen(port, HOST, () => {
  const actual = server.address().port;
  console.log(`[misk] listening on http://${HOST}:${actual}`);
  if (globalsInstalled.length) console.log(`[misk] runtime shims installed: ${globalsInstalled.join(', ')}`);
  console.log(`[misk] database: ${file}`);

  if (migrations) {
    console.log(`[misk] migrations: ${migrations.already} recorded before, ${migrations.applied.length} applied, ${migrations.absorbed.length} absorbed by schema.sql, ${migrations.superseded.length} superseded`);
    for (const name of migrations.applied) console.log(`[misk]   applied  ${name}`);
    for (const note of migrations.absorbed) console.log(`[misk]   absorbed ${note}`);
    for (const name of migrations.superseded) console.log(`[misk]   skipped  ${name}`);
  }

  if (firstAdmin) {
    console.log(`[misk] first run: manager account ${firstAdmin.fromSchema ? 'from schema.sql' : 'created'}`);
    console.log(`[misk]   username: ${firstAdmin.username}`);
    console.log(`[misk]   password: ${firstAdmin.password}`);
    console.log('[misk]   the program asks for a new password on first sign-in');
  }

  console.log(`[misk] ready in ${Date.now() - startedAt}ms`);
});

let shutdown = () => {};

function shutdownNow(signal) {
  console.log(`[misk] ${signal}: shutting down`);
  server.close(() => {
    try { db.close(); } catch {}
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
}

shutdown = shutdownNow;

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
