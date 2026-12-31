/* فيكستشر أساسي للتستات اللي بتقرا من سيرفر شغّال (MISK_BASE) على قاعدة فيها
   بيانات الإنتاج من غير أصناف ولا كاشير:
   - صنفين إعادة بيع برصيد ≥ 2 (30-sale-line-pricing محتاجهم)
   - مستخدم كاشير (36-notifications بيدخل بيه)
   بيتشغل أكتر من مرة بأمان: بيفحص الأول ومش بيكرر لو موجود. */
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from '../lib.mjs';

export function seedFixtures(dbPath, options = {}) {
  const cashierUser = options.cashierUser || process.env.MISK_CASHIER_USER || 'cashier1';
  const cashierPass = options.cashierPass || process.env.MISK_CASHIER_PASS || 'cashpw';
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  const added = { products: 0, cashier: false };

  const stocked = db.prepare('SELECT COUNT(*) AS n FROM products WHERE active = 1 AND stock_qty >= 2').get().n;
  if (!stocked) {
    const insert = db.prepare(
      `INSERT INTO products (name, kind, unit, stock_qty, cost_per_unit, sale_price,
         size_ml, category, min_qty, pack_unit, pack_factor, pack_price, allow_pack_break,
         created_at, updated_at)
       VALUES (?, 'resale', 'قطعة', ?, ?, ?, ?, 'عطور', 0, '', 0, 0, 0,
         '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z')`
    );
    insert.run('عود كمبودي', 20, 40, 120, 50);
    insert.run('مسك أبيض', 12, 30, 90, 30);
    added.products = 2;
  }

  const user = db.prepare('SELECT id FROM users WHERE username = ?').get(cashierUser);
  if (!user) {
    db.prepare(
      `INSERT INTO users (username, password_hash, role, active, created_at, must_change_password)
       VALUES (?, ?, 'cashier', 1, '2026-12-30T00:00:00.000Z', 0)`
    ).run(cashierUser, hashPassword(cashierPass));
    added.cashier = true;
  }

  db.close();
  return added;
}

export function fixturesDbPath() {
  return process.env.MISK_DB || '/tmp/misk-dev.sqlite';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dbPath = fixturesDbPath();
  const added = seedFixtures(dbPath);
  console.log(`fixtures: ${dbPath} — أصناف مضافة: ${added.products}، كاشير مضاف: ${added.cashier}`);
}
