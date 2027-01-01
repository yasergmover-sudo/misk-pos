// Screen pass: every route of the app, at three widths, against the local dev server.
// Uses headless Chrome over CDP. Chrome is already running with --remote-debugging-port.
//
//   node tests/screen-pass.mjs [port] [cdpPort]
//
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.argv[2] || 8787);
const CDP = Number(process.argv[3] || 9222);
const BASE = `http://localhost:${PORT}`;
const OUT = '/workspace/misk-fix/docs/review/shots';

const ROUTES = [
  'dashboard', 'stock', 'sale', 'returns', 'purchases',
  'customers', 'expenses', 'reports', 'settings', 'products'
];

const WIDTHS = [
  { name: '1440', width: 1440, height: 900 },
  { name: '1366', width: 1366, height: 768 },
  { name: '390', width: 390, height: 844 }
];

async function json(url) {
  const res = await fetch(url);
  return res.json();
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
      }
    };
    ws.onerror = (e) => reject(e);
    ws.onopen = () => {
      resolve({
        events,
        send(method, params = {}) {
          const msgId = ++id;
          ws.send(JSON.stringify({ id: msgId, method, params }));
          return new Promise((r, rj) => pending.set(msgId, { resolve: r, reject: rj }));
        },
        close: () => ws.close()
      });
    };
  });
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });

  // A real session, minted the same way the login form does.
  const login = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin' })
  });
  const setCookie = login.headers.getSetCookie?.() || [];
  const token = (setCookie.join(';').match(/misk_session=([a-f0-9]{64})/) || [])[1];
  if (!token) throw new Error('no session token from /api/login');

  const targets = await json(`http://127.0.0.1:${CDP}/json/list`);
  const page = targets.find(t => t.type === 'page');
  if (!page) throw new Error('no page target');
  const cdp = await connect(page.webSocketDebuggerUrl);

  await cdp.send('Network.enable');
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.setCookie', {
    name: 'misk_session', value: token, domain: 'localhost', path: '/'
  });

  const report = [];

  for (const viewport of WIDTHS) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width, height: viewport.height,
      deviceScaleFactor: 1, mobile: viewport.width < 500
    });

    for (const route of ROUTES) {
      cdp.events.length = 0;
      await cdp.send('Page.navigate', { url: `${BASE}/#/${route}` });
      await new Promise(r => setTimeout(r, 3000));

      const info = await cdp.send('Runtime.evaluate', {
        expression: `(() => {
          const main = document.querySelector('main') || document.body;
          const controls = [...main.querySelectorAll('button, a, input, select, textarea')];
          const dead = controls.filter(el => el.disabled).map(el => (el.getAttribute('data-action') || el.getAttribute('data-field') || el.textContent || el.tagName).trim().slice(0, 40));
          const body = (main.innerText || '').replace(/\\s+/g, ' ').trim();
          return JSON.stringify({
            url: location.href,
            title: document.title,
            textLen: body.length,
            sample: body.slice(0, 200),
            controls: controls.length,
            disabled: dead.slice(0, 12),
            scrollW: document.documentElement.scrollWidth,
            viewW: window.innerWidth
          });
        })()`,
        returnByValue: true
      });

      const data = JSON.parse(info.result.value || '{}');
      const errors = cdp.events
        .filter(e => e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error')
        .map(e => (e.params.args || []).map(a => a.value || a.description || '').join(' ').slice(0, 160));

      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const file = path.join(OUT, `${route}-${viewport.name}.png`);
      fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));

      report.push({
        route, viewport: viewport.name, ...data,
        overflowX: data.scrollW > data.viewW + 1,
        consoleErrors: errors,
        screenshot: file
      });
      console.log(`${viewport.name} ${route}: ${data.textLen} chars, ${data.controls} controls` +
        (data.scrollW > data.viewW + 1 ? `, OVERFLOW ${data.scrollW}>${data.viewW}` : '') +
        (errors.length ? `, ${errors.length} console errors` : ''));
    }
  }

  fs.writeFileSync('/workspace/misk-fix/docs/review/screen-pass.json', JSON.stringify(report, null, 2));
  console.log(`\nwrote docs/review/screen-pass.json (${report.length} captures)`);
  cdp.close();
}

main().catch((error) => {
  console.error('screen pass failed:', error.message);
  process.exit(1);
});
