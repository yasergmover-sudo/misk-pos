/* D1 binding emulation over better-sqlite3.

   better-sqlite3 is the driver because it publishes prebuilt binaries for every
   Electron ABI the product targets (electron-v110 for Electron 22 on Windows 7,
   and the modern ones for 10/11), so the shop's machine never needs a compiler.
   The surface here is the one the worker uses: prepare/bind/first/all/run/batch. */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

function bindValue(value) {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  return value;
}

function rowOut(row) {
  if (!row) return undefined;
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = typeof value === 'bigint' ? Number(value) : value;
  }
  return out;
}

class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...args) {
    return new Statement(this.db, this.sql, args.map(bindValue));
  }

  _trace(started) {
    if (!process.env.MISK_SQL_TRACE) return;
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    console.error(`[sql] ${ms.toFixed(1)}ms ${this.sql.replace(/\s+/g, ' ').trim().slice(0, 110)}`);
  }

  async all() {
    const started = process.hrtime.bigint();
    const rows = this.db.prepare(this.sql).all(...this.params);
    this._trace(started);
    return { results: rows.map(rowOut), success: true, meta: { changes: 0, last_row_id: 0 } };
  }

  async first(column) {
    const started = process.hrtime.bigint();
    const row = rowOut(this.db.prepare(this.sql).get(...this.params));
    this._trace(started);
    if (!row) return null;
    if (column) return row[column] === undefined ? null : row[column];
    return row;
  }

  syncRun() {
    const started = process.hrtime.bigint();
    const info = this.db.prepare(this.sql).run(...this.params);
    this._trace(started);
    return {
      success: true,
      results: [],
      meta: {
        changes: Number(info.changes),
        last_row_id: Number(info.lastInsertRowid),
        duration: Number(process.hrtime.bigint() - started) / 1e6
      }
    };
  }

  async run() {
    return this.syncRun();
  }
}

export class D1Database {
  constructor(file) {
    this.path = file;
    this.db = new Database(file);
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
    if (file !== ':memory:') {
      this.db.pragma('journal_mode = WAL');
      this.db.pragma('synchronous = NORMAL');
    }
  }

  prepare(sql) {
    return new Statement(this.db, sql);
  }

  async batch(statements) {
    const runAll = this.db.transaction(items => items.map(statement => statement.syncRun()));
    return runAll(statements);
  }

  async exec(sql) {
    this.db.exec(sql);
    return { count: 0, duration: 0 };
  }

  close() {
    this.db.close();
  }
}
