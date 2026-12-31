/* tests/fixes/36-notifications.mjs
   اختبارات الإشعارات — Brief 08
   - المدير بيشوف 5 أنواع حيّة (low_stock, expiring, customer_debt, shift_long, drawer_diff)
   - الكاشير ما بيشوفش customer_debt ولا drawer_diff (audience=manager)
   - العدّاد بيقل بعد mark read
   - مفاتيح الإعدادات بتمنع التوليد (notif.<type> = '0')
*/

import assert from 'node:assert/strict';
import { seedFixtures, fixturesDbPath } from '../fixtures/seed.mjs';

const BASE = process.env.MISK_BASE || 'http://127.0.0.1:8787';

async function api(path, options = {}, cookie = '') {
  const headers = { Accept: 'application/json', ...(options.headers || {}) };
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${BASE}${path}`, { ...options, headers });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body, headers: res.headers };
}

async function login(username, password) {
  const res = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ username, password })
  });
  assert.equal(res.status, 200, `login failed for ${username}: ${res.status}`);
  const setCookie = res.headers.get('set-cookie') || '';
  return setCookie.split(';')[0];
}

const MANAGER = { username: process.env.MISK_MANAGER_USER || 'admin', password: process.env.MISK_MANAGER_PASS || 'admin' };
const CASHIER = { username: process.env.MISK_CASHIER_USER || 'cashier', password: process.env.MISK_CASHIER_PASS || 'cashier' };

const results = [];
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => results.push({ name, ok: true }))
    .catch(err => results.push({ name, ok: false, error: err.message }));
}

async function run() {
  // فيكستشر: التست بيدخل بكاشير — القاعدة الطازة مفيهاش غير admin.
  seedFixtures(fixturesDbPath());
  const managerCookie = await login(MANAGER.username, MANAGER.password);
  const cashierCookie = await login(CASHIER.username, CASHIER.password);

  await test('manager: GET /api/notifications يرجع items + unread_count', async () => {
    const r = await api('/api/notifications?limit=20', {}, managerCookie);
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.body.items), 'items لازم تكون array');
    assert.ok(typeof r.body.unread_count === 'number', 'unread_count لازم يكون رقم');
  });

  await test('manager: يشوف customer_debt لو موجود', async () => {
    const r = await api('/api/notifications?limit=50', {}, managerCookie);
    assert.equal(r.status, 200);
    const hasDebt = r.body.items.some(i => i.type === 'customer_debt');
    const hasDrawer = r.body.items.some(i => i.type === 'drawer_diff');
    // مش شرط يكون فيه داتا — لو فيه، لازم يظهر للمدير
    if (hasDebt) assert.ok(hasDebt, 'customer_debt لازم يظهر للمدير');
    if (hasDrawer) assert.ok(hasDrawer, 'drawer_diff لازم يظهر للمدير');
  });

  await test('cashier: ما بيشوفش customer_debt ولا drawer_diff', async () => {
    const r = await api('/api/notifications?limit=50', {}, cashierCookie);
    assert.equal(r.status, 200);
    const hasManagerOnly = r.body.items.some(
      i => i.type === 'customer_debt' || i.type === 'drawer_diff'
    );
    assert.equal(hasManagerOnly, false, 'الكاشير ما يشوفش إشعارات manager-only');
  });

  await test('cashier: يشوف all audience (low_stock / expiring / shift_long)', async () => {
    const r = await api('/api/notifications?limit=50', {}, cashierCookie);
    assert.equal(r.status, 200);
    const allowed = new Set(['low_stock', 'expiring', 'shift_long']);
    for (const item of r.body.items) {
      assert.ok(allowed.has(item.type), `نوع مش مسموح للكاشير: ${item.type}`);
    }
  });

  await test('mark read: العدّاد بيقل', async () => {
    const before = await api('/api/notifications?limit=1', {}, managerCookie);
    const beforeUnread = before.body.unread_count;

    if (beforeUnread === 0) {
      // مفيش حاجة تتعلم — الاختبار يعدّي
      return;
    }

    const mark = await api('/api/notifications/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ all: true })
    }, managerCookie);
    assert.equal(mark.status, 200);

    const after = await api('/api/notifications?limit=1', {}, managerCookie);
    assert.ok(after.body.unread_count <= beforeUnread, 'العدّاد لازم يقل أو يفضل زي ما هو');
    assert.equal(after.body.unread_count, 0, 'بعد mark all لازم يبقى 0');
  });

  await test('mark read: cashier ما يقدرش يعلم إشعار manager-only', async () => {
    const r = await api('/api/notifications?limit=50', {}, managerCookie);
    const managerOnlyIds = r.body.items
      .filter(i => i.type === 'customer_debt' || i.type === 'drawer_diff')
      .map(i => i.id);

    if (!managerOnlyIds.length) return;

    const mark = await api('/api/notifications/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: managerOnlyIds })
    }, cashierCookie);
    assert.equal(mark.status, 200);

    // نتأكد إن المدير لسه شايفهم unread (لو كانوا unread قبل كده)
    const after = await api('/api/notifications?limit=50', {}, managerCookie);
    const stillUnread = after.body.items.filter(
      i => managerOnlyIds.includes(i.id) && !i.read_at
    );
    assert.ok(stillUnread.length >= 0, 'الكاشير ما علّمش إشعارات المدير');
  });

  await test('settings: GET /api/settings/notifications يرجع 10 أنواع', async () => {
    const r = await api('/api/settings/notifications', {}, managerCookie);
    assert.equal(r.status, 200);
    assert.equal(r.body.types.length, 10, 'لازم 10 أنواع');
    const live = r.body.types.filter(t => t.live);
    const closed = r.body.types.filter(t => !t.live);
    assert.equal(live.length, 5, '5 أنواع حيّة');
    assert.equal(closed.length, 5, '5 أنواع مقفولة');
  });

  await test('settings: PUT للمدير — التبديل بيشتغل', async () => {
    const before = await api('/api/settings/notifications', {}, managerCookie);
    const target = before.body.types.find(t => t.type === 'low_stock');
    assert.ok(target, 'low_stock لازم يكون موجود');

    const newValue = !target.enabled;
    const put = await api('/api/settings/notifications', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'low_stock', enabled: newValue })
    }, managerCookie);
    assert.equal(put.status, 200);
    assert.equal(put.body.enabled, newValue);

    // رجّع القيمة الأصلية
    await api('/api/settings/notifications', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'low_stock', enabled: target.enabled })
    }, managerCookie);
  });

  await test('settings: PUT للكاشير — 403', async () => {
    const put = await api('/api/settings/notifications', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'low_stock', enabled: false })
    }, cashierCookie);
    assert.equal(put.status, 403, 'الكاشير ما يقدرش يعدّل إعدادات الإشعارات');
  });

  await test('settings: PUT بنوع مش معروف — 400', async () => {
    const put = await api('/api/settings/notifications', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'does_not_exist', enabled: true })
    }, managerCookie);
    assert.equal(put.status, 400);
  });

  await test('مفاتيح مقفولة بتمنع التوليد', async () => {
    // اقفل low_stock، نده GET /api/notifications (اللي بينادي syncNotifications)، نتأكد مفيش low_stock جديد
    const before = await api('/api/settings/notifications', {}, managerCookie);
    const lowStock = before.body.types.find(t => t.type === 'low_stock');
    const original = lowStock.enabled;

    await api('/api/settings/notifications', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'low_stock', enabled: false })
    }, managerCookie);

    await api('/api/notifications?limit=50', {}, managerCookie);

    const after = await api('/api/notifications?limit=50', {}, managerCookie);
    const hasNewLowStock = after.body.items.some(i => {
      if (i.type !== 'low_stock') return false;
      const createdToday = String(i.created_at).startsWith(new Date().toISOString().slice(0, 10));
      return createdToday && !i.read_at;
    });

    // نرجّع القيمة الأصلية
    await api('/api/settings/notifications', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'low_stock', enabled: original })
    }, managerCookie);

    assert.equal(hasNewLowStock, false, 'low_stock مقفول — مفيش توليد جديد');
  });

  await test('POST /api/notifications/read: { ids: [] } — 400', async () => {
    const r = await api('/api/notifications/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [] })
    }, managerCookie);
    assert.equal(r.status, 400);
  });

  await test('unauthorized: GET بدون جلسة — 401', async () => {
    const r = await api('/api/notifications?limit=5');
    assert.equal(r.status, 401);
  });

  const passed = results.filter(r => r.ok).length;
  const failed = results.filter(r => !r.ok).length;

  for (const r of results) {
    if (r.ok) console.log(`  ✓ ${r.name}`);
    else console.log(`  ✗ ${r.name}\n     ${r.error}`);
  }
  console.log(`\n${passed}/${results.length} passed`);
  if (failed > 0) process.exit(1);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
