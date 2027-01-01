// The dashboard's shift card, driven in real Chrome: open a drawer, read the expected
// cash, meet the three numbers before a close, be refused for an unexplained
// difference on the screen itself, then close for real.
//
//   node tests/shift-card-ui.mjs [port] [cdpPort]
import fs from 'node:fs';

const PORT = Number(process.argv[2] || 8787);
const CDP = Number(process.argv[3] || 9222);
const BASE = `http://localhost:${PORT}`;
const OUT = '/workspace/misk-fix/docs/review/shots';
const wait = ms => new Promise(r => setTimeout(r, ms));

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  ' + JSON.stringify(detail).slice(0, 260) : ''}`);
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
const cardText = () => ev(`document.querySelector('[data-shift-card]')?.innerText.replace(/\\n+/g, ' | ') || ''`);

await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await cdp.send('Page.navigate', { url: `${BASE}/login.html` });
await wait(1200);
await ev(`fetch('/api/login', { method: 'POST', credentials: 'same-origin',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin' }) }).then(r => r.status)`, true);
await cdp.send('Page.navigate', { url: `${BASE}/#dashboard` });
await wait(3200);

const before = await cardText();
check('the card says there is no open shift', before.includes('مفيش وردية مفتوحة'), before.slice(0, 120));

/* open the drawer */
const opened = await ev(`(() => {
  const card = document.querySelector('[data-shift-card]');
  const btn = [...card.querySelectorAll('button')].find(b => b.textContent.trim() === 'فتح الوردية');
  if (!btn) return 'no-button';
  btn.click();
  const dlg = card.querySelector('[data-shift-dialog="open"]');
  if (!dlg || !dlg.open) return 'no-dialog';
  dlg.querySelector('input[name="opening_float"]').value = '500';
  dlg.querySelector('form').requestSubmit();
  return 'submitted';
})()`);
check('the open dialog submits', opened === 'submitted', { opened });
await wait(2000);

const open = await cardText();
check('the card switches to the open shift', open.includes('الوردية الحالية'), open.slice(0, 160));
check('the expected cash is the opening float', open.includes('500.00'), open.slice(0, 200));
check('the three drawer actions are on the card',
  open.includes('مصروف نثري') && open.includes('سحب نقدي من الدرج') && open.includes('إقفال الوردية'),
  open.slice(0, 240));
await shot('dashboard-shift-open-1440');

/* the close dialog carries the three numbers */
const dialogLabels = await ev(`(() => {
  const card = document.querySelector('[data-shift-card]');
  const btn = [...card.querySelectorAll('button')].find(b => b.textContent.trim() === 'إقفال الوردية');
  if (!btn) return null;
  btn.click();
  const dlg = card.querySelector('[data-shift-dialog="close"]');
  return dlg ? dlg.innerText.replace(/\\n+/g, ' | ') : null;
})()`);
check('the close dialog shows the expected cash', String(dialogLabels).includes('النقدية المتوقعة'), dialogLabels);
check('the close dialog asks for the counted cash', String(dialogLabels).includes('النقدية المعدودة'), dialogLabels);
check('the close dialog asks for the reason of a difference', String(dialogLabels).includes('سبب الفرق'), dialogLabels);

/* an unexplained difference is refused on the screen */
const refusal = await ev(`(async () => {
  const card = document.querySelector('[data-shift-card]');
  const dlg = card.querySelector('[data-shift-dialog="close"]');
  dlg.querySelector('input[name="counted_cash"]').value = '400';
  dlg.querySelector('input[name="close_note"]').value = '';
  dlg.querySelector('form').requestSubmit();
  await new Promise(r => setTimeout(r, 1600));
  const err = dlg.querySelector('[data-shift-close-error]');
  return { open: dlg.open, error: err ? (err.hidden ? '' : err.textContent.trim()) : '' };
})()`, true);
check('a difference with no reason is refused on the screen',
  refusal.open === true && /الفرق/.test(refusal.error), refusal);
const stillOpen = await cardText();
check('the refused close left the shift open', stillOpen.includes('الوردية الحالية'), stillOpen.slice(0, 120));
await shot('dashboard-shift-close-refused-1440');

/* and a real close */
const closed = await ev(`(async () => {
  const card = document.querySelector('[data-shift-card]');
  const dlg = card.querySelector('[data-shift-dialog="close"]');
  dlg.querySelector('input[name="counted_cash"]').value = '500';
  dlg.querySelector('form').requestSubmit();
  await new Promise(r => setTimeout(r, 2000));
  return document.querySelector('[data-shift-card]').innerText.replace(/\\n+/g, ' | ');
})()`, true);
check('a matching count closes the drawer', closed.includes('مفيش وردية مفتوحة'), closed.slice(0, 160));

const failed = results.filter(r => !r.ok).length;
console.log(`\nDashboard shift card: ${results.length - failed}/${results.length} checks passed`);
console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS');
process.exitCode = failed ? 1 : 0;
cdp.close();
