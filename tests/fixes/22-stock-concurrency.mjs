// 22 — التزامن: قراءة رصيد ثم كتابته لازم ترفض لو الرصيد اتغيّر في النص.
// الاختبار ده لازم يفشل على الكود القديم (اللي بيكتب قيمة مطلقة) وينجح بعد الإصلاح.
//
//   node tests/pending/22-stock-concurrency.mjs
//
import { freshDb } from './h.mjs';

const w = await freshDb('concurrency');
const { call, cookie, db } = w;

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) { pass++; console.log('PASS ', name); }
  else { fail++; console.log('FAIL ', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300)); }
};

db.db.exec(`INSERT INTO products(name,kind,unit,stock_qty,cost_per_unit,sale_price,category,min_qty,created_at,updated_at)
VALUES ('عطر تزامن','resale','قطعة',10,100,200,'عطور',3,'2026-12-30','2026-12-30');`);
const pid = db.db.prepare("SELECT id FROM products WHERE name='عطر تزامن'").get().id;

// التداخل: العملية بتقرأ الرصيد 10، وقبل ما تكتب، حد تاني بيضيف 5 على نفس الصنف.
const inner = w.env.DB;
const origBatch = inner.batch.bind(inner);
let injected = false;
inner.batch = (statements) => {
  if (!injected) {
    injected = true;
    db.db.exec(`UPDATE products SET stock_qty = stock_qty + 5 WHERE id = ${pid}`);
  }
  return origBatch(statements);
};

const res = await call('POST', `/api/products/${pid}/stock-in`, { cookie, body: { qty: 5, unit_cost: 100, idempotency_key: 'conc-1' } });
inner.batch = origBatch;

const row = db.db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(pid);
const movements = db.db.prepare('SELECT COUNT(*) n FROM stock_movements WHERE product_id = ?').get(pid).n;

check('الطلب اللي اتداخل عليه مرفوض بـ409 stock_conflict', res.status === 409 && (res.json?.error === 'stock_conflict' || res.json?.error === 'stock_conflict_retry'), { status: res.status, body: res.json });
check('الرصيد النهائي 15 (10 + 5 اللي دخلت في النص)، مش قيمة مبنية على قراءة قديمة', row.stock_qty === 15, row.stock_qty);
check('مفيش حركة اتسجلت للطلب المرفوض', movements === 0, movements);

// الطلب بعد كده (قراءة جديدة) لازم ينجح ويضيف 5 على 15
const second = await call('POST', `/api/products/${pid}/stock-in`, { cookie, body: { qty: 5, unit_cost: 100, idempotency_key: 'conc-2' } });
const after = db.db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(pid).stock_qty;
const movements2 = db.db.prepare('SELECT COUNT(*) n FROM stock_movements WHERE product_id = ?').get(pid).n;
check('الطلب اللي بعد كده بينجح', second.status === 200, { status: second.status, body: second.json });
check('الرصيد بقى 20 بعد العملية الناجحة', after === 20, after);
check('حركة واحدة اتسجلت', movements2 === 1, movements2);

console.log(`\nالتزامن: ${pass}/${pass + fail} checks passed`);
console.log(fail ? 'RESULT: FAIL' : 'RESULT: PASS');
process.exitCode = fail ? 1 : 0;
