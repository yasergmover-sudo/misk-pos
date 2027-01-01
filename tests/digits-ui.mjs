// Digits, read back from the DOM character by character, on every money screen.
// The owner's rule: Latin digits, one system everywhere. This walks the text nodes,
// finds any Arabic-Indic digit (U+0660-U+0669, U+06F0-U+06F9), and fails on the first
// one, then shoots لوحة التحكم and البيع at 1440 and 390.
//
//   node tests/digits-ui.mjs [port] [cdpPort]
import fs from 'node:fs';

const PORT = Number(process.argv[2] || 8787);
const CDP = Number(process.argv[3] || 9222);
const BASE = `http://localhost:${PORT}`;
const OUT = '/workspace/misk-fix/docs/review/shots';
const wait = ms => new Promise(r => setTimeout(r, ms));

const PAGES = ['dashboard', 'sale', 'stock', 'invoices', 'customers', 'expenses', 'suppliers', 'settings'];
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  ' + JSON.stringify(detail).slice(0, 320) : ''}`);
}
function connect(u) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(u);
    let id = 0;
    const p = new Map();
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id && p.has(m.id)) {
        const { resolve: r, reject: rj } = p.get(m.id);
        p.delete(m.id);
        m.error ? rj(new Error(JSON.stringify(m.error))) : r(m.result);
      }
    };
    ws.onerror = rej;
    ws.onopen = () => res({
      send(method, params = {}) {
        const i = ++id;
        ws.send(JSON.stringify({ id: i, method, params }));
        return new Promise((r, rj) => {
          const t = setTimeout(() => { p.delete(i); rj(new Error('timeout ' + method)); }, 20000);
          p.set(i, { resolve: v => { clearTimeout(t); r(v); }, reject: e => { clearTimeout(t); rj(e); } });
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
async function ev(x, awaitPromise = false) {
  const r = await cdp.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result.value;
}
async function shot(name) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64'));
}

await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await cdp.send('Page.navigate', { url: `${BASE}/login.html` });
await wait(1200);
await ev(`fetch('/api/login', { method: 'POST', credentials: 'same-origin',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin' }) }).then(r => r.status)`, true);

const ARABIC_INDIC = `(() => {
  const re = /[\\u0660-\\u0669\\u06f0-\\u06f9]/;
  const hits = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walk.nextNode())) {
    const t = n.textContent.trim();
    if (t && re.test(t)) {
      hits.push({ text: t.slice(0, 40), codes: [...t].slice(0, 12).map(c => c.codePointAt(0).toString(16)).join(' ') });
    }
  }
  return hits;
})()`;

for (const page of PAGES) {
  await cdp.send('Page.navigate', { url: `${BASE}/#${page}` });
  await wait(2400);
  const hits = await ev(ARABIC_INDIC);
  check(`${page}: no Arabic-Indic digits`, Array.isArray(hits) && hits.length === 0, hits);
}

/* the two screens the owner opens most, at both widths */
for (const [w, h] of [[1440, 900], [390, 844]]) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
  for (const page of ['dashboard', 'sale']) {
    await cdp.send('Page.navigate', { url: `${BASE}/#${page}` });
    await wait(2600);
    const hits = await ev(ARABIC_INDIC);
    check(`${page} at ${w}: no Arabic-Indic digits`, Array.isArray(hits) && hits.length === 0, hits);
    const overflow = await ev(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })`);
    check(`${page} at ${w}: no sideways scroll`, overflow.sw <= overflow.iw + 1, overflow);
    await shot(`digits-${page}-${w}`);
  }
}

/* the shift start time reads Arabic, not AM/PM */
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await cdp.send('Page.navigate', { url: `${BASE}/#dashboard` });
await wait(2400);
const opened = await ev(`(() => {
  const card = document.querySelector('[data-shift-card]');
  const btn = [...card.querySelectorAll('button')].find(b => b.textContent.trim() === 'فتح الوردية');
  if (!btn) return 'already-open';
  btn.click();
  const dlg = card.querySelector('[data-shift-dialog="open"]');
  dlg.querySelector('input[name="opening_float"]').value = '500';
  dlg.querySelector('form').requestSubmit();
  return 'opened';
})()`);
await wait(2000);
const startLine = await ev(`document.querySelector('[data-shift-card]')?.innerText.replace(/\\n+/g, ' | ') || ''`);
check('the shift card opened', String(startLine).includes('الوردية الحالية'), startLine.slice(0, 120));
check('the start time is Arabic, not AM/PM', /ص|م/.test(startLine) && !/AM|PM/i.test(startLine), startLine.slice(0, 140));
await shot('digits-dashboard-shift-1440');

const failed = results.filter(r => !r.ok).length;
console.log(`\nDigits: ${results.length - failed}/${results.length} checks passed`);
console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS');
process.exitCode = failed ? 1 : 0;
cdp.close();
