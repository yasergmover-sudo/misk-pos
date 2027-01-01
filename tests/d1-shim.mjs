// Minimal D1 emulation over node:sqlite, enough for the Misk worker.
import { DatabaseSync } from 'node:sqlite';

function normalizeRow(row) {
  if (!row) return null;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = typeof v === 'bigint' ? Number(v) : v;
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
    return new Statement(this.db, this.sql, args.map(v => (v === undefined ? null : v)));
  }
  _stmt() {
    return this.db.prepare(this.sql);
  }
  _trace(t0) {
    if (!process.env.MISK_SQL_TRACE) return;
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    console.error(`[sql] ${ms.toFixed(1)}ms ${this.sql.replace(/\s+/g, ' ').trim().slice(0, 110)}`);
  }
  async all() {
    const t0 = process.hrtime.bigint();
    const stmt = this._stmt();
    const rows = stmt.all(...this.params).map(normalizeRow);
    this._trace(t0);
    return { results: rows, success: true, meta: { changes: 0, last_row_id: 0 } };
  }
  async first(column) {
    const t0 = process.hrtime.bigint();
    const stmt = this._stmt();
    const row = normalizeRow(stmt.get(...this.params));
    this._trace(t0);
    if (!row) return null;
    if (column) return row[column] === undefined ? null : row[column];
    return row;
  }
  async run() {
    const stmt = this._stmt();
    const info = stmt.run(...this.params);
    return {
      success: true,
      meta: {
        changes: Number(info.changes),
        last_row_id: Number(info.lastInsertRowid),
        duration: 0
      }
    };
  }
}

export class D1 {
  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys = ON;');
  }
  prepare(sql) {
    return new Statement(this.db, sql);
  }
  async batch(statements) {
    const out = [];
    this.db.exec('BEGIN');
    try {
      for (const st of statements) out.push(await st.run());
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return out;
  }
  async exec(sql) {
    this.db.exec(sql);
    return { count: 0, duration: 0 };
  }
}

export function makeEnv(db) {
  return {
    DB: db,
    ASSETS: {
      async fetch() {
        return new Response('asset', { status: 404 });
      }
    }
  };
}
