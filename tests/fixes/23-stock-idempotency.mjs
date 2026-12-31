// 23 — إعادة نفس الطلب بنفس المفتاح: نتيجة مخزّنة، مفيش خصم تاني، ومفتاح مستعمل ببيانات مختلفة مرفوض.
// بيفشل على الكود الحالي (مفيش idempotency_key ولا جدول stock_operation_requests).
//
//   node tests/pending/23-stock-idempotency.mjs
//
import { freshDb } from './h.mjs';

const { call, cookie, db } = await freshDb('idempotency');
let pass = 0, fail = 0;
const check = (n, ok, x) => { if (ok) { pass++; console.log('PASS ', n); } else { fail++; console.log('FAIL ', n, x === undefined ? '' : JSON.stringify(x).slice(0, 260)); } };

db.db.exec(`INSERT INTO products(name,kind,unit,stock_qty,cost_per_unit,sale_price,category,min_qty,created_at,updated_at)
VALUES ('عطر مفتاح','resale','قطعة',10,100,200,'عطور',3,'2026-12-30','2026-12-30');`);
const pid = db.db.prepare("SELECT id FROM products WHERE name='عطر مفتاح'").get().id;
const qty = () => db.db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(pid).stock_qty;
const moves = () => db.db.prepare('SELECT COUNT(*) n FROM stock_movements WHERE product_id = ?').get(pid).n;

const key = 'test-key-0001';
const first = await call('POST', `/api/products/${pid}/stock-in`, { cookie, body: { qty: 5, unit_cost: 100, idempotency_key: key } });
check('الطلب الأول بينجح', first.status === 200, { status: first.status, body: first.json });
check('الرصيد 15 بعد الطلب الأول', qty() === 15, qty());

const replay = await call('POST', `/api/products/${pid}/stock-in`, { cookie, body: { qty: 5, unit_cost: 100, idempotency_key: key } });
check('إعادة نفس المفتاح بنفس البيانات ترجّع 200', replay.status === 200, { status: replay.status, body: replay.json });
check('الرصيد مااتغيّرش في الإعادة (لسه 15)', qty() === 15, qty());
check('مفيش حركة زيادة', moves() === 1, moves());

const different = await call('POST', `/api/products/${pid}/stock-in`, { cookie, body: { qty: 9, unit_cost: 100, idempotency_key: key } });
check('نفس المفتاح بكمية مختلفة ← 409 idempotency_key_reused', different.status === 409 && different.json?.error === 'idempotency_key_reused', { status: different.status, body: different.json });
check('الرصيد لسه 15', qty() === 15, qty());

const noKey = await call('POST', `/api/products/${pid}/stock-in`, { cookie, body: { qty: 1, unit_cost: 100 } });
check('طلب بدون مفتاح ← 400', noKey.status === 400, { status: noKey.status, body: noKey.json });

console.log(`\nالمفاتيح: ${pass}/${pass + fail} checks passed`);
console.log(fail ? 'RESULT: FAIL' : 'RESULT: PASS');
process.exitCode = fail ? 1 : 0;
