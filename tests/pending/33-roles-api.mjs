// 33 — الرتب والصلاحيات (026): المصدر الجديد، حماية المدير، وآخر مدير.
//   node tests/pending/33-roles-api.mjs [port] [dbPath]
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
const me = await api('GET', '/api/me', admin);
check('المدير بيرجّع رتبته من جدول الرتب', me.json?.user?.role === 'manager', me.json?.user);
check('المدير عنده كل الصلاحيات', (me.json?.user?.permissions || []).length === 13, { count: (me.json?.user?.permissions || []).length });
check('blends.manage موجودة للمدير', (me.json?.user?.permissions || []).includes('blends.manage'));

const cashierCookie = await login('cashier1', 'admin');
const meCashier = await api('GET', '/api/me', cashierCookie);
check('الكاشير رتبته cashier', meCashier.json?.user?.role === 'cashier', meCashier.json?.user);
check('الكاشير مالوش blends.manage', !(meCashier.json?.user?.permissions || []).includes('blends.manage'), meCashier.json?.user?.permissions);

const list = await api('GET', '/api/roles', admin);
const roles = list.json?.roles || [];
check('الرتب التلاتة موجودة', roles.length >= 3 && ['manager', 'cashier', 'warehouse'].every(n => roles.some(r => r.name === n)), roles.map(r => r.name));
const managerRole = roles.find(r => r.name === 'manager');
check('كل رتبة بتعرض كل الصلاحيات مطفية وشغالة', (managerRole?.permissions || []).length === 13, { count: (managerRole?.permissions || []).length });
check('رتبة المدير is_system', managerRole?.is_system === 1);

const cashierRole = roles.find(r => r.name === 'cashier');
const cashierBlend = (cashierRole?.permissions || []).find(p => p.permission === 'blends.manage');
check('صلاحية الخلطة مطفية للكاشير', cashierBlend?.allowed === false, cashierBlend);

// إنشاء رتبة
const created = await api('POST', '/api/roles', admin, { name: 'كاشير تجريبي', permissions: { sales: true, returns: false } });
check('إنشاء رتبة جديدة', created.status === 200 || created.status === 201, { status: created.status, error: created.json?.error });
const newRole = created.json?.role || created.json;
check('الرتبة الجديدة ظهرت بصلاحياتها', newRole && newRole.name === 'كاشير تجريبي', newRole && { id: newRole.id, name: newRole.name });

// ربط مستخدم
const db = new DatabaseSync(DB);
const cashierUser = db.prepare("SELECT id FROM users WHERE username = 'cashier1'").get();
const assigned = await api('PUT', `/api/users/${cashierUser.id}/role`, admin, { role_id: newRole?.id });
check('تحويل مستخدم لرتبة تانية', assigned.status === 200, { status: assigned.status, error: assigned.json?.error });
const meAfter = await api('GET', '/api/me', await login('cashier1', 'admin'));
check('المستخدم بقى على الرتبة الجديدة', meAfter.json?.user?.role === 'كاشير تجريبي', meAfter.json?.user?.role);
check('الصلاحيات بقت من الرتبة الجديدة', (meAfter.json?.user?.permissions || []).length === 1, meAfter.json?.user?.permissions);

// مسح رتبة عليها مستخدمين
const delWithUsers = await api('DELETE', `/api/roles/${newRole?.id}`, admin);
check('مفيش مسح رتبة عليها مستخدمين', delWithUsers.status === 400 || delWithUsers.status === 409, { status: delWithUsers.status, error: delWithUsers.json?.error });

// رجّع الكاشير لرتبته
const back = await api('PUT', `/api/users/${cashierUser.id}/role`, admin, { role_id: cashierRole.id });
check('رجوع الكاشير لرتبته', back.status === 200, { status: back.status });

// مسح الرتبة بعد ما فضيت
const delOk = await api('DELETE', `/api/roles/${newRole?.id}`, admin);
check('مسح الرتبة الفاضية', delOk.status === 200 || delOk.status === 204, { status: delOk.status, error: delOk.json?.error });

// حماية رتبة المدير
const delManager = await api('DELETE', `/api/roles/${managerRole.id}`, admin);
check('مفيش مسح لرتبة المدير', delManager.status === 400 || delManager.status === 409, { status: delManager.status, error: delManager.json?.error });
const allPerms = {};
for (const p of (managerRole.permissions || [])) allPerms[p.permission] = p.allowed;
const renameManager = await api('PUT', `/api/roles/${managerRole.id}`, admin, { name: 'مدير تاني', permissions: allPerms });
check('مفيش إعادة تسمية لرتبة المدير', renameManager.status === 400 && renameManager.json?.error === 'system_role', { status: renameManager.status, error: renameManager.json?.error });

// آخر مدير
const adminUser = db.prepare("SELECT id FROM users WHERE username = 'admin'").get();
const demote = await api('PUT', `/api/users/${adminUser.id}/role`, admin, { role_id: cashierRole.id });
check('آخر مدير مينفعش يخرج من رتبة المدير', demote.status === 400 || demote.status === 409, { status: demote.status, error: demote.json?.error });
db.close();

console.log(`\nالرتب (API): ${out.filter(Boolean).length}/${out.length}`);
console.log(out.every(Boolean) ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(0);
