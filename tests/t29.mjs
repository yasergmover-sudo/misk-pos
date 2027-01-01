// الرصيد المستحق وعدد المدينين: من customers.balance بدل مسح تاريخ الفواتير.
// الاختبار بيقارن الرقمين بالطريقة القديمة على قاعدة فيها ٢٠,٠٠٠ فاتورة.
import fs from 'node:fs';
const DB = process.env.MISK_BIG_DB || '/tmp/stress.sqlite';
if (!fs.existsSync(DB)) {
  console.log('SKIP: قاعدة الاختبار الكبيرة مش موجودة (' + DB + ')');
  process.exit(0);
}
const { DatabaseSync } = await import('node:sqlite');
const db = new DatabaseSync(DB);

const hasCancelled = db.prepare("PRAGMA table_info(sales)").all().some(c => c.name === 'cancelled_at');
const oldSql = `
  SELECT COALESCE(SUM(remaining), 0) AS outstanding,
         COUNT(DISTINCT CASE WHEN remaining > 0 THEN customer_id END) AS debtors
  FROM sales
  WHERE customer_id IS NOT NULL${hasCancelled ? ' AND cancelled_at IS NULL' : ''}
`;
const oldRow = db.prepare(oldSql).get();

const newRow = db.prepare(`
  SELECT COALESCE(SUM(balance), 0) AS outstanding,
         COALESCE(SUM(CASE WHEN balance > 0 THEN 1 ELSE 0 END), 0) AS debtors
  FROM customers
`).get();

const sales = db.prepare('SELECT COUNT(*) n FROM sales').get().n;
const customers = db.prepare('SELECT COUNT(*) n FROM customers').get().n;

console.log('sales rows      :', sales, '| customers rows:', customers);
console.log('old (sales scan):', JSON.stringify(oldRow));
console.log('new (customers) :', JSON.stringify(newRow));

const planOld = db.prepare('EXPLAIN QUERY PLAN ' + oldSql).all().map(r => r.detail);
const planNew = db.prepare(`EXPLAIN QUERY PLAN
  SELECT COALESCE(SUM(balance),0), COALESCE(SUM(CASE WHEN balance>0 THEN 1 ELSE 0 END),0)
  FROM customers`).all().map(r => r.detail);
console.log('plan old        :', planOld.join(' | '));
console.log('plan new        :', planNew.join(' | '));

const same = Number(oldRow.outstanding) === Number(newRow.outstanding)
  && Number(oldRow.debtors) === Number(newRow.debtors);
console.log(same ? '\nPASS: نفس الرقمين، والقراءة بقت بعدد العملاء مش بعدد الفواتير' : '\nFAIL: الأرقام مختلفة');
process.exit(same ? 0 : 1);
