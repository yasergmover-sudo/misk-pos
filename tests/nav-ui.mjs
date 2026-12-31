// Nav restructure proof: the seven-entry sidebar, the legacy hashes that must keep
// working, and the cashier's reduced list — driven in real headless Chrome.
//
//   node tests/nav-ui.mjs [port] [cdpPort]
//
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const PORT = Number(process.argv[2] || 8787);
const CDP = Number(process.argv[3] || 9222);
const BASE = `http://localhost:${PORT}`;
const OUT = '/workspace/misk-fix/docs/review/shots';
const DB_FILE = process.env.MISK_DB || '/tmp/misk-dev.sqlite';

// the owner's program order, eight entries: حاسبة عرض السعر was removed by the lead on 30/12
const EXPECTED = [
  ['dashboard', 'لوحة التحكم'],
  ['sale', 'البيع'],
  ['stock', 'المخزون'],
  ['invoices', 'الفواتير والمرتجعات'],
  ['customers', 'العملاء'],
  ['suppliers', 'الموردون'],
  ['expenses', 'المصروفات اليومية'],
  ['settings', 'الإعدادات']
];

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  ' + JSON.stringify(detail).slice(0, 300) : ''}`);
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    const events = [];
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve: r, reject: rj } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? rj(new Error(JSON.stringify(msg.error))) : r(msg.result);
      } else if (msg.method) {
        events.push(msg);
        if (msg.method === 'Page.javascriptDialogOpening') {
          ws.send(JSON.stringify({ id: ++id, method: 'Page.handleJavaScriptDialog', params: { accept: true } }));
        }
      }
    };
    ws.onerror = (e) => reject(e);
    ws.onopen = () => resolve({
      events,
      send(method, params = {}) {
        const msgId = ++id;
        ws.send(JSON.stringify({ id: msgId, method, params }));
        return new Promise((r, rj) => {
          const timer = setTimeout(() => { pending.delete(msgId); rj(new Error(`cdp ${method} timed out`)); }, 20000);
          pending.set(msgId, {
            resolve: (v) => { clearTimeout(timer); r(v); },
            reject: (e) => { clearTimeout(timer); rj(e); }
          });
        });
      },
      close: () => ws.close()
    });
  });
}

const wait = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(OUT, { recursive: true });

  const login = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin' })
  });
  const token = ((login.headers.getSetCookie?.() || []).join(';').match(/misk_session=([a-f0-9]{64})/) || [])[1];
  if (!token) throw new Error('no manager session');

  /* a cashier account with the forced-change flag cleared, so the shell renders */
  const cashierUser = `navcash${Date.now().toString().slice(-6)}`;
  const created = await fetch(`${BASE}/api/users`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `misk_session=${token}` },
    body: JSON.stringify({ username: cashierUser, password: 'cashier-pass-1', role: 'cashier' })
  });
  if (created.status !== 200) throw new Error(`cashier create failed ${created.status}`);
  const db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.prepare("UPDATE users SET must_change_password = 0 WHERE username = ?").run(cashierUser);
  db.close();
  const cashierLogin = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: cashierUser, password: 'cashier-pass-1' })
  });
  const cashierToken = ((cashierLogin.headers.getSetCookie?.() || []).join(';').match(/misk_session=([a-f0-9]{64})/) || [])[1];
  if (!cashierToken) throw new Error('no cashier session');

  const targets = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
  const cdp = await connect(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await cdp.send('Network.enable');
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  /* sign in inside the page, so the cookie lands the way the app itself sets it */
  async function as(username, password) {
    await cdp.send('Page.navigate', { url: `${BASE}/login.html` });
    await wait(1200);
    const status = await evalJs(`fetch('/api/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: ${JSON.stringify(username)}, password: ${JSON.stringify(password)} })
    }).then(r => r.status).catch(() => 0)`, true);
    if (status !== 200) throw new Error(`login failed for ${username}: ${status}`);
  }

  async function whoAmI(token) {
    const r = await fetch(`${BASE}/api/me`, { headers: { cookie: `misk_session=${token}` } });
    if (!r.ok) return { status: r.status };
    const d = await r.json().catch(() => ({}));
    return d.user || {};
  }

  async function evalJs(expression, awaitPromise = false) {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  }

  async function go(hash, ms = 2200) {
    await cdp.send('Page.navigate', { url: `${BASE}/${hash}` });
    await wait(ms);
  }

  async function sidebar() {
    return JSON.parse(await evalJs(`(() => {
      const nav = document.querySelector('.sidebar nav.nav-list');
      if (!nav) return JSON.stringify({ missing: true });
      const items = [...nav.querySelectorAll('button[data-route]')];
      return JSON.stringify({
        routes: items.map(b => b.dataset.route),
        labels: items.map(b => (b.innerText || '').replace(/\\s+/g, ' ').trim()),
        current: (items.find(b => b.getAttribute('aria-current') === 'page') || {}).dataset?.route || null,
        title: (document.querySelector('.page-title') || {}).innerText || ''
      });
    })()`));
  }

  function consoleErrors() {
    return cdp.events
      .filter(e => e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error')
      .map(e => (e.params.args || []).map(a => a.value || a.description || '').join(' ').slice(0, 160));
  }

  async function shot(name) {
    const s = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(s.data, 'base64'));
  }

  /* ---------------------------------------------------------- manager, 1440 */
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await as('admin', 'admin');
  cdp.events.length = 0;
  await go('#/dashboard');

  const managerWho = await whoAmI(token);
  check('the manager session is really the manager', managerWho.role === 'manager', managerWho);
  const manager = await sidebar();
  check('the sidebar renders', !manager.missing, manager);
  check('nine entries', manager.routes?.length === 9, manager.routes);
  check('the order and labels are the ones he gave',
    JSON.stringify(manager.routes) === JSON.stringify(EXPECTED.map(e => e[0])) &&
    JSON.stringify(manager.labels) === JSON.stringify(EXPECTED.map(e => e[1])),
    { routes: manager.routes, labels: manager.labels });
  check('products, returns, purchases and reports are gone from the sidebar',
    !['products', 'returns', 'purchases', 'reports'].some(id => manager.routes?.includes(id)), manager.routes);
  check('no console errors on the dashboard', consoleErrors().length === 0, consoleErrors());
  await shot('nav-1440-dashboard');

  /* legacy hashes still land somewhere real */
  cdp.events.length = 0;
  await go('#/products');
  const legacyProducts = await sidebar();
  check('#/products lands on the stock screen', legacyProducts.current === 'stock', legacyProducts);
  check('no console errors on the legacy products hash', consoleErrors().length === 0, consoleErrors());

  await go('#/returns');
  const legacyReturns = await sidebar();
  check('#/returns lands on the invoices screen', legacyReturns.current === 'invoices', legacyReturns);

  await go('#/purchases');
  const legacyPurchases = await sidebar();
  check('#/purchases lands on the suppliers screen', legacyPurchases.current === 'suppliers', legacyPurchases);

  /* ---------------------------------------------------------- cashier, 1440 */
  await as(cashierUser, 'cashier-pass-1');
  cdp.events.length = 0;
  await go('#/dashboard');
  const cashierWho = await whoAmI(cashierToken);
  check('the cashier session is really the cashier', cashierWho.role === 'cashier', cashierWho);
  const cashier = await sidebar();
  check('a cashier does not see reports or purchases in the sidebar',
    !cashier.routes?.includes('reports') && !cashier.routes?.includes('purchases'), cashier.routes);
  check('a cashier still sees the screens they are allowed',
    ['dashboard', 'sale', 'stock', 'invoices', 'customers', 'expenses'].every(r => cashier.routes?.includes(r)), cashier.routes);
  check('no console errors for a cashier', consoleErrors().length === 0, consoleErrors());

  await go('#/purchases');
  const cashierPurchases = await sidebar();
  check('a cashier following #/purchases does not land on purchases',
    cashierPurchases.current !== 'purchases', cashierPurchases);

  /* ---------------------------------------------------------- phone, 390 */
  await as('admin', 'admin');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  cdp.events.length = 0;
  await go('#/dashboard', 2600);
  const phone = JSON.parse(await evalJs(`(() => {
    const bar = document.querySelector('.bottom-nav');
    const items = bar ? [...bar.querySelectorAll('button[data-route]')] : [];
    return JSON.stringify({
      bar: !!bar,
      routes: items.map(b => b.dataset.route),
      labels: items.map(b => (b.innerText || '').replace(/\\s+/g, ' ').trim()),
      scrollW: document.documentElement.scrollWidth,
      viewW: window.innerWidth
    });
  })()`));
  check('the phone bar still renders', phone.bar, phone);
  check('no horizontal overflow at 390', phone.scrollW <= phone.viewW + 1, phone);
  await shot('nav-390-dashboard');

  const failed = results.filter(r => !r.ok);
  fs.writeFileSync('/workspace/misk-fix/docs/review/nav-ui.json', JSON.stringify({
    ran_at: new Date().toISOString(),
    manager, cashier, phone, results
  }, null, 2));
  console.log(`\nNav UI: ${results.length - failed.length}/${results.length} checks passed`);
  console.log(failed.length ? 'RESULT: FAIL' : 'RESULT: PASS');
  cdp.close();
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((error) => {
  console.error('nav ui failed:', error.message);
  process.exit(1);
});
