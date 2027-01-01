// بناء قاعدة من الصفر بالطريقة الصح: schema.sql (الشكل الحالي) ثم الميجريشنز
// اللي جت بعده بس. الميجريشنز 001..041 تاريخية ومدمجة في schema.sql، وإعادة
// تشغيلها على قاعدة جديدة بتعيد بناء جداول بشكل قديم (002 بيرمي expiry_date
// وده اللي كان بيوقّع 041).
//
// الأخطاء هنا **مش** بتتبلع: أي خطأ غير متوقع بيرمي باسم الملف ونص الخطأ.
import fs from 'node:fs';
import path from 'node:path';

export const SCHEMA_BASELINE_THROUGH = 41;

const EXPECTED = [/already exists/i, /duplicate column name/i];

export function migrationFiles(root = process.cwd()) {
  const dir = path.join(root, 'server/migrations');
  return fs.readdirSync(dir)
    .filter(f => f.endsWith('.sql'))
    .sort()
    .map(f => ({ file: f, number: Number(f.slice(0, 3)), path: path.join(dir, f) }));
}

export function buildDatabase(db, { root = process.cwd(), verbose = false } = {}) {
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(fs.readFileSync(path.join(root, 'schema.sql'), 'utf8'));

  const applied = [];
  const skipped = [];

  for (const m of migrationFiles(root)) {
    if (m.number <= SCHEMA_BASELINE_THROUGH) continue;

    const sql = fs.readFileSync(m.path, 'utf8');

    try {
      db.exec(sql);
      applied.push(m.file);
    } catch (error) {
      const message = String(error?.message || error);

      if (EXPECTED.some(pattern => pattern.test(message))) {
        skipped.push(`${m.file}: ${message}`);
        continue;
      }

      throw new Error(`migration ${m.file} failed: ${message}`);
    }
  }

  if (verbose) {
    console.log('applied:', applied.join(', '));
    if (skipped.length) console.log('already present:', skipped.join(' | '));
  }

  return { applied, skipped };
}
