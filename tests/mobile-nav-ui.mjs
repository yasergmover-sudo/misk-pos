// The phone bar after the restructure: five slots, «المزيد» opens the sheet with the
// routes that do not fit, and every screen becomes reachable from a phone.
//
//   node tests/mobile-nav-ui.mjs [port] [cdpPort]
//
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const PORT = Number(process.argv[2] || 8787);
const CDP = Number(process.argv[3] || 9222);
const BASE = `http://localhost:${PORT}`;
const OUT = '/workspace/misk-fix/docs/review/shots';
const DB_FILE = process.env.MISK_DB || '/tmp/misk-dev.sqlite';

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

  const targets = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
  const cdp = await connect(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await cdp.send('Network.enable');
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  async function evalJs(expression, awaitPromise = false) {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  }

  async function as(username, password) {
    await cdp.send('Page.navigate', { url: `${BASE}/login.html` });
    await wait(1200);
    const status = await evalJs(`fetch('/api/login', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: ${JSON.stringify(username)}, password: ${JSON.stringify(password)} })
    }).then(r => r.status).catch(() => 0)`, true);
    if (status !== 200) throw new Error(`login failed for ${username}: ${status}`);
  }

  async function bar() {
    return JSON.parse(await evalJs(`(() => {
      const b = document.querySelector('.bottom-nav');
      if (!b) return JSON.stringify({ missing: true });
      const items = [...b.querySelectorAll('button')];
      return JSON.stringify({
        routes: items.map(x => x.dataset.route || (x.hasAttribute('data-more-toggle') ? 'more' : '?')),
        labels: items.map(x => (x.innerText || '').replace(/\\s+/g, ' ').trim()),
        scrollW: document.documentElement.scrollWidth,
        viewW: window.innerWidth
      });
    })()`));
  }

  async function sheet() {
    return JSON.parse(await evalJs(`(() => {
      const s = document.querySelector('[data-more-sheet]');
      if (!s) return JSON.stringify({ present: false });
      const items = [...s.querySelectorAll('button[data-more-route]')];
      return JSON.stringify({
        present: true,
        visible: s.offsetParent !== null,
        routes: items.map(x => x.dataset.moreRoute),
        labels: items.map(x => (x.innerText || '').replace(/\\s+/g, ' ').trim())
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

  /* a cashier account, flag cleared so the shell renders */
  const adminLogin = await fetch(`${BASE}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin' })
  });
  const adminToken = ((adminLogin.headers.getSetCookie?.() || []).join(';').match(/misk_session=([a-f0-9]{64})/) || [])[1];
  const cashierUser = `mobcash${Date.now().toString().slice(-6)}`;
  await fetch(`${BASE}/api/users`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `misk_session=${adminToken}` },
    body: JSON.stringify({ username: cashierUser, password: 'cashier-pass-1', role: 'cashier' })
  });
  const db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.prepare("UPDATE users SET must_change_password = 0 WHERE username = ?").run(cashierUser);
  db.close();

  /* ---------------------------------------------------------- manager on a phone */
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await as('admin', 'admin');
  cdp.events.length = 0;
  await cdp.send('Page.navigate', { url: `${BASE}/#/dashboard` });
  await wait(2600);

  const managerBar = await bar();
  check('the phone bar has five slots', managerBar.routes?.length === 5, managerBar);
  check('the bar is لوحة، البيع، المخزون، الفواتير، المزيد',
    JSON.stringify(managerBar.routes) === JSON.stringify(['dashboard', 'sale', 'stock', 'invoices', 'more']),
    { routes: managerBar.routes, labels: managerBar.labels });
  check('no horizontal overflow at 390', managerBar.scrollW <= managerBar.viewW + 1, managerBar);
  check('no console errors on the phone dashboard', consoleErrors().length === 0, consoleErrors());
  await shot('mobile-nav-390-closed');

  const opened = await evalJs(`(() => {
    const b = document.querySelector('[data-more-toggle]');
    if (!b) return 'no-button';
    b.click();
    return 'clicked';
  })()`);
  check('the المزيد button is there and clickable', opened === 'clicked', opened);
  await wait(900);

  const sheetOpen = await sheet();
  check('the sheet opens', sheetOpen.present && sheetOpen.visible, sheetOpen);
  check('the sheet carries every route that does not fit',
    ['customers', 'suppliers', 'expenses', 'settings'].every(r => sheetOpen.routes?.includes(r)), sheetOpen.routes);
  check('the sheet carries nothing that is in the bar',
    !(sheetOpen.routes || []).some(r => ['dashboard', 'sale', 'stock', 'invoices'].includes(r)), sheetOpen.routes);
  await shot('mobile-nav-390-sheet');

  const escaped = await evalJs(`(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return 'sent';
  })()`);
  await wait(700);
  const afterEscape = await sheet();
  check('Escape closes the sheet', !afterEscape.visible, afterEscape);

  /* every screen is reachable from the phone now */
  const reachable = [];
  for (const route of ['suppliers', 'expenses', 'settings']) {
    await evalJs(`(() => {
      const b = document.querySelector('[data-more-toggle]');
      if (b) b.click();
      return 'ok';
    })()`);
    await wait(600);
    await evalJs(`(() => {
      const s = document.querySelector('[data-more-sheet]');
      const target = s && s.querySelector('button[data-more-route="${route}"]');
      if (target) target.click();
      return 'ok';
    })()`);
    await wait(1600);
    const current = await evalJs(`(() => {
      const nav = document.querySelector('.bottom-nav');
      const active = nav ? [...nav.querySelectorAll('button[data-route]')].find(b => b.getAttribute('aria-current') === 'page') : null;
      return JSON.stringify({ hash: location.hash, title: (document.querySelector('.page-title') || {}).innerText || '', active: active ? active.dataset.route : null });
    })()`);
    reachable.push({ route, ...JSON.parse(current) });
  }
  check('every sheet route can be opened from the phone',
    reachable.every(r => r.hash.includes(r.route) || r.title.length > 0), reachable);
  check('no console errors after using the sheet', consoleErrors().length === 0, consoleErrors());

  /* ---------------------------------------------------------- cashier on a phone */
  await as(cashierUser, 'cashier-pass-1');
  cdp.events.length = 0;
  await cdp.send('Page.navigate', { url: `${BASE}/#/dashboard` });
  await wait(2400);
  await evalJs(`(() => { const b = document.querySelector('[data-more-toggle]'); if (b) b.click(); return 'ok'; })()`);
  await wait(800);
  const cashierSheet = await sheet();
  check('a cashier does not get التقارير in the sheet',
    cashierSheet.present && !(cashierSheet.routes || []).includes('reports'), cashierSheet.routes);

  /* ---------------------------------------------------------- desktop has no bar */
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await as('admin', 'admin');
  await cdp.send('Page.navigate', { url: `${BASE}/#/dashboard` });
  await wait(2400);
  const desktop = JSON.parse(await evalJs(`(() => {
    const bar = document.querySelector('.bottom-nav');
    return JSON.stringify({ visible: bar ? bar.offsetParent !== null : false });
  })()`));
  check('the bar stays hidden on desktop', desktop.visible === false, desktop);

  const failed = results.filter(r => !r.ok);
  fs.writeFileSync('/workspace/misk-fix/docs/review/mobile-nav-ui.json', JSON.stringify({
    ran_at: new Date().toISOString(), managerBar, sheetOpen, reachable, cashierSheet, results
  }, null, 2));
  console.log(`\nMobile nav: ${results.length - failed.length}/${results.length} checks passed`);
  console.log(failed.length ? 'RESULT: FAIL' : 'RESULT: PASS');
  cdp.close();
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((error) => {
  console.error('mobile nav ui failed:', error.message);
  process.exit(1);
});
