// Seeds a disposable dev database with products the sale grid can sell.
// The sale grid only shows kind in ('resale','mixed'), so most rows are 'resale'.
//   MISK_DB=/tmp/x.sqlite node dev-server.mjs 8834   (start, wait, stop)
//   node tests/seed-products.mjs /tmp/x.sqlite
import { DatabaseSync } from 'node:sqlite';

const file = process.argv[2];
if (!file) throw new Error('usage: node tests/seed-products.mjs <sqlite file>');

const db = new DatabaseSync(file);

const names = [
  'عود كمبودي', 'مسك أبيض', 'عنبر', 'زعفران', 'ورد طائفي', 'صندل',
  'ياسمين', 'لافندر', 'برغموت', 'فانيليا', 'مسك أسود', 'خشب الصندل'
];

const now = new Date().toISOString();

const insert = db.prepare(`
  INSERT INTO products (
    name, kind, unit, stock_qty, cost_per_unit, sale_price, size_ml, category,
    min_qty, created_at, updated_at, avg_cost, last_cost, code, barcode, description, active
  ) VALUES (?, ?, 'مل', ?, ?, ?, ?, 'زيوت', ?, ?, ?, ?, ?, ?, ?, 'صنف تجريبي للقياس', 1)
`);

let n = 0;
const stamp = String(Date.now()).slice(-5);
let failed = 0;
for (let i = 0; i < names.length; i += 1) {
  try {
  insert.run(
    names[i],
    i < 3 ? 'oil' : 'resale',
    500,
    0.4,
    Number((1.2 + i * 0.15).toFixed(2)),
    12,
    5,
    now,
    now,
    0.4,
    0.4,
    `T${String(i + 1).padStart(3, '0')}`,
    `9${stamp}${String(i).padStart(2, '0')}`
  );
  n += 1;
  } catch (e) { failed += 1; console.log('skip', names[i], e.message); }
}

const total = db.prepare('SELECT COUNT(*) AS c FROM products').get();
console.log('inserted', n, 'failed', failed, '· products now', total.c);
db.close();
