// قاعدة من الصفر: الشكل النهائي لازم يكون كامل — الأعمدة والفهارس وأنواع الحركات.
// الاختبار ده هو اللي بيمنع عيب «التركيب الجديد» إنه يرجع.
import fs from 'node:fs';
import { D1 } from './d1-shim.mjs';
import { buildDatabase } from './migrate.mjs';

const dbPath = '/tmp/misk-t32.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
const { applied } = buildDatabase(db.db, { verbose: true });

const cols = table => db.db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
const indexes = table => db.db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name=?").all(table).map(r => r.name);
const sqlOf = name => db.db.prepare("SELECT sql FROM sqlite_master WHERE name=?").get(name)?.sql || '';

const checks = [];
const check = (label, ok, detail = '') => {
  checks.push({ label, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' | ' + detail : ''}`);
};

check('expiry_date على products', cols('products').includes('expiry_date'));
check('expiry_date على stock_movements', cols('stock_movements').includes('expiry_date'), cols('stock_movements').join(','));
check('user_id على stock_movements', cols('stock_movements').includes('user_id'));
check('cost_adjustment مسموح في stock_movements', sqlOf('stock_movements').includes('cost_adjustment'));
check('sale_cancellations موجود', !!sqlOf('sale_cancellations'));
check('sale_requests موجود', !!sqlOf('sale_requests'));
check('error_log بالشكل الجديد', cols('error_log').includes('created_at'));
check('فهرس sales.created_at', indexes('sales').includes('idx_sales_created_at'), indexes('sales').join(','));
check('فهرس returns.created_at', indexes('returns').includes('idx_returns_created_at'));
check('فهرس expenses.created_at', indexes('expenses').includes('idx_expenses_created_at'));
check('فهرس sale_cancellations.sale_id', indexes('sale_cancellations').includes('idx_sale_cancellations_sale'));
check('backup_snapshot_chunks موجود (نسخة الأمان الكاملة)', !!sqlOf('backup_snapshot_chunks'));
check('backup_snapshots فيه kind/bytes/chunk_count',
  ['kind', 'bytes', 'chunk_count'].every(c => cols('backup_snapshots').includes(c)),
  cols('backup_snapshots').join(','));
check('ميجريشنز مطبقة بعد 041', applied.length > 0, applied.join(','));

const failed = checks.filter(c => !c.ok);
console.log(failed.length ? `\n${failed.length} فحص فشل` : '\nPASS: قاعدة من الصفر طلعت بالشكل النهائي كامل');
process.exit(failed.length ? 1 : 0);
