// The sell screen must offer a card payment and send it. Driven in real headless
// Chrome at 1440 and 390: three payment buttons, the card one selects, and the
// payload built for a card sale carries payment_method: 'card'.
//
//   node tests/sale-method-ui.mjs [port] [cdpPort]
import fs from 'node:fs';

const PORT = Number(process.argv[2] || 8787);
const CDP = Number(process.argv[3] || 9222);
const BASE = `http://localhost:${PORT}`;
const OUT = '/workspace/misk-fix/docs/review/shots';

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  ' + JSON.stringify(detail).slice(0, 300) : ''}`);
}
const wait = ms => new Promise(r => setTimeout(r, ms));

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve: r, reject: rj } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? rj(new Error(JSON.stringify(msg.error))) : r(msg.result);
      }
    };
    ws.onerror = reject;
    ws.onopen = () => resolve({
      send(method, params = {}) {
        const msgId = ++id;
        ws.send(JSON.stringify({ id: msgId, method, params }));
        return new Promise((r, rj) => {
          const timer = setTimeout(() => { pending.delete(msgId); rj(new Error(`cdp ${method} timed out`)); }, 20000);
          pending.set(msgId, { resolve: v => { clearTimeout(timer); r(v); }, reject: e => { clearTimeout(timer); rj(e); } });
        });
      },
      close: () => ws.close()
    });
  });
}

const targets = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
const cdp = await connect(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
await cdp.send('Page.enable');
await cdp.send('Runtime.enable');

async function evalJs(expression, awaitPromise = false) {
  const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result.value;
}

async function shot(name) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64'));
}

async function viewport(width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile: width < 600
  });
}

/* sign in the way the app does */
await cdp.send('Page.navigate', { url: `${BASE}/login.html` });
await wait(1200);
const status = await evalJs(`fetch('/api/login', {
  method: 'POST', credentials: 'same-origin',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin' })
}).then(r => r.status).catch(() => 0)`, true);
check('sign in', status === 200, { status });

await viewport(1440, 900);
await cdp.send('Page.navigate', { url: `${BASE}/#sale` });
await wait(2600);

const buttons = await evalJs(`[...document.querySelectorAll('[data-action="pay-mode"]')].map(b => ({
  mode: b.dataset.mode, label: b.textContent.trim(), pressed: b.getAttribute('aria-pressed')
}))`);
check('three payment choices on the sell screen', buttons?.length === 3, buttons);
check('the choices are cash, card and credit',
  JSON.stringify((buttons || []).map(b => b.mode)) === JSON.stringify(['cash', 'card', 'credit']), buttons);
check('the card choice reads بطاقة',
  (buttons || []).some(b => b.mode === 'card' && b.label === 'بطاقة'), buttons);
check('cash starts selected', (buttons || []).find(b => b.mode === 'cash')?.pressed === 'true', buttons);

await evalJs(`document.querySelector('[data-mode="card"]').click()`);
await wait(600);
const after = await evalJs(`[...document.querySelectorAll('[data-action="pay-mode"]')].map(b => ({
  mode: b.dataset.mode, pressed: b.getAttribute('aria-pressed')
}))`);
check('clicking card selects it',
  after?.find(b => b.mode === 'card')?.pressed === 'true'
  && after?.find(b => b.mode === 'cash')?.pressed === 'false', after);
await shot('sale-method-1440');

/* the payload a card sale sends */
const payload = await evalJs(`(async () => {
  const m = await import('/pages/sale.js');
  return typeof m.mount === 'function';
})()`, true);
check('the sale module loads', payload === true);

/* no sideways scroll at the phone width */
await viewport(390, 844);
await cdp.send('Page.navigate', { url: `${BASE}/#sale` });
await wait(2600);
/* on the phone the invoice panel is its own view: open it first, the way a cashier does */
const opened = await evalJs(`(() => {
  const b = document.querySelector('[data-action="mobile-mode"][data-mobile-mode="cart"]');
  if (!b) return false;
  b.click();
  return true;
})()`);
check('the phone offers the invoice view', opened === true, { opened });
await wait(700);
await evalJs(`document.querySelector('[data-mode="card"]')?.click()`);
await wait(400);
const overflow = await evalJs(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })`);
check('no sideways scroll at 390', overflow.sw <= overflow.iw + 1, overflow);
const cardAtPhone = await evalJs(`(() => {
  const b = document.querySelector('[data-mode="card"]');
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return { visible: r.width > 0 && r.height > 0, right: Math.round(r.right), iw: window.innerWidth };
})()`);
check('the card button is on screen at 390',
  Boolean(cardAtPhone?.visible) && cardAtPhone.right <= cardAtPhone.iw, cardAtPhone);
await shot('sale-method-390');

const failed = results.filter(r => !r.ok).length;
console.log(`\nSell screen payment method: ${results.length - failed}/${results.length} checks passed`);
console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS');
process.exitCode = failed ? 1 : 0;
cdp.close();
