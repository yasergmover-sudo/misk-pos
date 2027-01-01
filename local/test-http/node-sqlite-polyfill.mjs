/* node:sqlite for Node 16.

   The shipped test harness (tests/d1-shim.mjs) imports DatabaseSync from
   node:sqlite, which only exists from Node 22. Electron 22 / Windows 7 runs
   Node 16, so the suite gets the same API over better-sqlite3. The test files
   are untouched; only the driver module is substituted. */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

export class DatabaseSync {
  constructor(file) {
    this.path = file;
    this._db = new Database(file);
  }

  exec(sql) {
    this._db.exec(sql);
  }

  prepare(sql) {
    const db = this._db;
    return {
      all: (...params) => db.prepare(sql).all(...params),
      get: (...params) => db.prepare(sql).get(...params),
      run: (...params) => {
        const info = db.prepare(sql).run(...params);
        return { changes: info.changes, lastInsertRowid: Number(info.lastInsertRowid) };
      }
    };
  }

  close() {
    this._db.close();
  }
}
