// Shared harness for the fix tests: every test starts from a copy of the
// pre-deploy production dump, migrated exactly like production (008 + 009).
import fs from 'node:fs';
import path from 'node:path';
import {
  loadWorker, applySqlFile, applySqlText, hashPassword, q, one, loginCookie
} from '../lib.mjs';

// المسارات نسبة لجذر الريبو مش للجهاز — عشان السويت تشتغل من أي checkout
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
export const DUMP = process.env.MISK_PROD_DUMP || path.join(ROOT, 'prod/misk-prod-backup.sql');
export const MIGRATIONS_DIR = process.env.MISK_MIGRATIONS || path.join(ROOT, 'server/migrations');

let failures = 0;
let checks = 0;

export function check(name, ok, detail) {
  checks += 1;
  if (!ok) failures += 1;
  const line = `${ok ? 'PASS' : 'FAIL'}  ${name}`;
  console.log(line);
  if (detail !== undefined) {
    console.log('      ' + JSON.stringify(detail));
  }
}

export function summary(title) {
  console.log(`\n${title}: ${checks - failures}/${checks} checks passed`);
  if (failures) {
    console.log('RESULT: FAIL');
    process.exitCode = 1;
  } else {
    console.log('RESULT: PASS');
  }
  return failures;
}

export async function freshDb(name, options = {}) {
  const file = `/tmp/misk-fix-${name}.sqlite`;
  try { fs.unlinkSync(file); } catch {}
  const w = await loadWorker(file);
  w.db.db.exec(fs.readFileSync(DUMP, 'utf8'));
  applySqlFile(w.db, '008-users-da50bda9.sql');
  applySqlFile(w.db, '009-images-1af83809.sql');
  for (const extra of fs.readdirSync(MIGRATIONS_DIR)) {
    // 001-009 are already in the dump; from 010 on the dump is behind.
    if (Number(extra.slice(0, 3)) >= 10) applySqlFile(w.db, extra);
  }
  // The dump carries the live hash; tests log in with a known password instead.
  // Because that replaces the shipped credential with a real one, migration 014's
  // forced-change flag is cleared too — except for the test that is about the flag.
  const hash = hashPassword('admin');
  const flag = options.keepDefaultFlag ? 1 : 0;
  applySqlText(w.db, `UPDATE settings SET value='${hash}' WHERE key='admin_password_hash';
UPDATE users SET password_hash='${hash}', must_change_password=${flag} WHERE username='admin';`);
  const login = await w.call('POST', '/api/login', { body: { username: 'admin', password: 'admin' } });
  const cookie = loginCookie('admin', 'admin', login);
  return { ...w, cookie, login };
}

export function addCashier(db, username = 'cashier') {
  const hash = hashPassword('cashier-pass');
  db.db.prepare(
    `INSERT INTO users (username, password_hash, role, active, created_at)
     VALUES (?, ?, 'cashier', 1, '2026-12-30T00:00:00.000Z')`
  ).run(username, hash);
  return { username, password: 'cashier-pass' };
}

export function addProduct(db, fields) {
  const base = {
    name: 'P', kind: 'resale', unit: 'قطعة', stock_qty: 0,
    cost_per_unit: 0, sale_price: 0, category: '', min_qty: 0
  };
  const row = { ...base, ...fields };
  const info = db.db.prepare(
    `INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, sale_price,
       category, min_qty, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, '2026-12-30', '2026-12-30')`
  ).run(row.name, row.kind, row.unit, row.stock_qty, row.cost_per_unit,
        row.sale_price, row.category, row.min_qty);
  return Number(info.lastInsertRowid);
}

export function addCustomer(db, name = 'عميل') {
  const info = db.db.prepare(
    `INSERT INTO customers (name, phone, note, balance, created_at, updated_at)
     VALUES (?, '', '', 0, '2026-12-30', '2026-12-30')`
  ).run(name);
  return Number(info.lastInsertRowid);
}

// Freeze `new Date()` / Date.now() so two writes can land in the same millisecond.
const RealDate = Date;
let frozen = null;

export function freezeTime(iso) {
  frozen = iso;
  const FakeDate = class extends RealDate {
    constructor(...args) {
      if (args.length === 0 && frozen) super(frozen);
      else super(...args);
    }
    static now() {
      return frozen ? new RealDate(frozen).getTime() : RealDate.now();
    }
  };
  globalThis.Date = FakeDate;
}

export function unfreezeTime() {
  frozen = null;
  globalThis.Date = RealDate;
}

export { q, one };
