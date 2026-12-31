// 24 — إدارة التصنيفات: إضافة، إعادة تسمية تحرّك كل الأصناف، حذف مرفوض لو مستخدم، وكاشير ممنوع.
// بيفشل على الكود الحالي (مفيش مسارات /api/categories).
//
//   node tests/pending/24-stock-categories.mjs
//
import { freshDb } from '../fixes/h.mjs';

const { call, cookie, db } = await freshDb('categories');
let pass = 0, fail = 0;
const check = (n, ok, x) => { if (ok) { pass++; console.log('PASS ', n); } else { fail++; console.log('FAIL ', n, x === undefined ? '' : JSON.stringify(x).slice(0, 260)); } };

db.db.exec(`INSERT INTO products(name,kind,unit,stock_qty,cost_per_unit,sale_price,category,min_qty,created_at,updated_at)
VALUES ('أ','resale','قطعة',5,10,20,'عطور',1,'2026-12-30','2026-12-30'),
       ('ب','resale','قطعة',5,10,20,'عطور',1,'2026-12-30','2026-12-30'),
       ('ج','resale','قطعة',5,10,20,'عطور',1,'2026-12-30','2026-12-30'),
       ('د','resale','قطعة',5,10,20,'',1,'2026-12-30','2026-12-30');`);

// التصنيفات في قاعدة حقيقية بتتزرع من الميجريشن؛ هنا بنزرعها زي الواقع
db.db.exec(`INSERT OR IGNORE INTO categories (name, created_at) VALUES ('عطور', CURRENT_TIMESTAMP)`);

const list = await call('GET', '/api/categories', { cookie });
check('قائمة التصنيفات بترجّع 200', list.status === 200, { status: list.status, body: list.json });
const perName = (n) => (list.json?.categories || []).find(c => c.name === n);
check('التصنيف الموجود «عطور» عليه 3 أصناف', perName('عطور')?.product_count === 3, list.json);

const created = await call('POST', '/api/categories', { cookie, body: { name: 'زيوت عطرية' } });
check('إضافة تصنيف جديد 200/201', created.status === 200 || created.status === 201, { status: created.status, body: created.json });
const list2 = await call('GET', '/api/categories', { cookie });
const added = (list2.json?.categories || []).find(c => c.name === 'زيوت عطرية');
check('التصنيف الجديد ظاهر بعدد 0', added && added.product_count === 0, list2.json);

const empty = (await call('POST', '/api/categories', { cookie, body: { name: '  ' } }));
check('اسم فاضي مرفوض 400', empty.status === 400, { status: empty.status, body: empty.json });

const id = perName('عطور')?.id;
const renamed = await call('PATCH', `/api/categories/${id}`, { cookie, body: { name: 'عطور جاهزة' } });
check('إعادة التسمية 200', renamed.status === 200, { status: renamed.status, body: renamed.json });
const moved = db.db.prepare("SELECT COUNT(*) n FROM products WHERE category = 'عطور جاهزة'").get().n;
const left = db.db.prepare("SELECT COUNT(*) n FROM products WHERE category = 'عطور'").get().n;
check('التلاتة أصناف اتحركوا للاسم الجديد', moved === 3, moved);
check('مفيش صنف فاضل بالاسم القديم', left === 0, left);

const delUsed = await call('DELETE', `/api/categories/${id}`, { cookie });
check('حذف تصنيف مستخدم مرفوض 409', delUsed.status === 409, { status: delUsed.status, body: delUsed.json });
const stillThere = db.db.prepare("SELECT COUNT(*) n FROM products WHERE category = 'عطور جاهزة'").get().n;
check('الأصناف زي ما هي بعد الرفض', stillThere === 3, stillThere);

const emptyId = added?.id;
const delEmpty = await call('DELETE', `/api/categories/${emptyId}`, { cookie });
check('حذف تصنيف فاضي ينجح', delEmpty.status === 200 || delEmpty.status === 204, { status: delEmpty.status, body: delEmpty.json });

const blank = db.db.prepare("SELECT COUNT(*) n FROM products WHERE category = ''").get().n;
check('منتج بتصنيف فاضي لسه صالح', blank === 1, blank);

const cashier = await call('GET', '/api/categories', { cookie: null });
check('بدون جلسة ممنوع 401/403', [401, 403].includes(cashier.status), { status: cashier.status });

console.log(`\nالتصنيفات: ${pass}/${pass + fail} checks passed`);
console.log(fail ? 'RESULT: FAIL' : 'RESULT: PASS');
process.exitCode = fail ? 1 : 0;
