// 34 — الموردون: القائمة بكشف الحساب، الدفع FIFO، وحماية المدير.
//   node tests/pending/34-suppliers.mjs [port] [dbPath]
import { DatabaseSync } from 'node:sqlite';
const PORT = Number(process.argv[2] || 8795);
const DB = process.argv[3] || process.env.MISK_DB || '/tmp/misk-dev.sqlite';
const base = `http://localhost:${PORT}`;
const out = [];
const check = (n, ok, d) => { out.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d !== undefined ? '  ' + JSON.stringify(d).slice(0, 240) : ''}`); };

async function login(user, pass) {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: user, password: pass }) });
  return (r.headers.get('set-cookie') || '').split(';')[0];
}
const api = async (method, path, cookie, body) => {
  const r = await fetch(`${base}${path}`, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.json(); } catch { json = null; }
  return { status: r.status, json };
};

const admin = await login('admin', 'admin');
const list = await api('GET', '/api/suppliers', admin);
check('قائمة الموردين بترجع can_edit للمدير', list.json?.can_edit === true, { can_edit: list.json?.can_edit });

const created = await api('POST', '/api/suppliers', admin, { name: 'مورد اختبار 34', phone: '01099998888', note: '' });
check('إضافة مورد', created.status === 200 || created.status === 201, { status: created.status, error: created.json?.error });
const supplierId = created.json?.supplier?.id ?? created.json?.id;
check('المورد رجع بمعرّف', !!supplierId, { supplierId });

const db = new DatabaseSync(DB);
const now = new Date().toISOString();
const ins = db.prepare("INSERT INTO purchases (supplier_id, total, paid, remaining, purchase_date, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)");
const r1 = ins.run(supplierId, 100, 0, 100, '2026-12-01T10:00:00.000Z', 'open', now, now);
const r2 = ins.run(supplierId, 50, 0, 50, '2026-12-05T10:00:00.000Z', 'open', now, now);
globalThis.__p34a = Number(r1.lastInsertRowid);
globalThis.__p34b = Number(r2.lastInsertRowid);
db.close();

const detail = await api('GET', `/api/suppliers/${supplierId}`, admin);
check('كشف الحساب بيرجّع المشتريات', (detail.json?.purchases || []).length === 2, { count: (detail.json?.purchases || []).length });
check('الرصيد = 150', Number(detail.json?.supplier?.balance) === 150, { balance: detail.json?.supplier?.balance });

const over = await api('POST', `/api/suppliers/${supplierId}/pay`, admin, { amount: 999, method: 'cash', note: '' });
check('دفع أكبر من المتبقي مرفوض', over.status === 400, { status: over.status, error: over.json?.error });

const pay = await api('POST', `/api/suppliers/${supplierId}/pay`, admin, { amount: 120, method: 'cash', note: 'دفعة اختبار' });
check('الدفع اتحفظ', pay.status === 200, { status: pay.status, error: pay.json?.error });

const db2 = new DatabaseSync(DB);
const first = db2.prepare("SELECT paid, remaining, status FROM purchases WHERE id = ?").get(globalThis.__p34a);
const second = db2.prepare("SELECT paid, remaining, status FROM purchases WHERE id = ?").get(globalThis.__p34b);
const payRow = db2.prepare('SELECT amount, method, created_by FROM supplier_payments WHERE supplier_id = ?').get(supplierId);
db2.close();
check('FIFO: أقدم فاتورة اتقفلت الأول', Number(first.remaining) === 0 && Number(first.paid) === 100, first);
check('FIFO: الباقي نزل على التانية', Number(second.remaining) === 30, second);
check('status المشتريات متغيّرش', second.status === 'open', { status: second.status });
check('الدفعة اتسجلت بالمبلغ والطريقة', payRow && Number(payRow.amount) === 120 && payRow.method === 'cash', payRow);
check('الدفعة مسجلة باسم اللي دفع', payRow && String(payRow.created_by).length > 0, payRow && { created_by: payRow.created_by });

const afterPay = await api('GET', `/api/suppliers/${supplierId}`, admin);
check('الرصيد بقى 30', Number(afterPay.json?.supplier?.balance) === 30, { balance: afterPay.json?.supplier?.balance });

const del = await api('DELETE', `/api/suppliers/${supplierId}`, admin);
check('حذف مورد عليه مشتريات مرفوض', del.status === 400 || del.status === 409, { status: del.status, error: del.json?.error });

const cashier = await login('cashier1', 'admin');
const cashierList = await api('GET', '/api/suppliers', cashier);
check('الكاشير يشوف القائمة', cashierList.status === 200, { status: cashierList.status });
check('can_edit = false للكاشير', cashierList.json?.can_edit === false, { can_edit: cashierList.json?.can_edit });
const cashierPay = await api('POST', `/api/suppliers/${supplierId}/pay`, cashier, { amount: 5, method: 'cash' });
check('الكاشير ممنوع من الدفع', cashierPay.status === 403, { status: cashierPay.status });
const cashierCreate = await api('POST', '/api/suppliers', cashier, { name: 'محاولة كاشير' });
check('الكاشير ممنوع من الإضافة', cashierCreate.status === 403, { status: cashierCreate.status });

console.log(`\nالموردون: ${out.filter(Boolean).length}/${out.length}`);
console.log(out.every(Boolean) ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(0);
