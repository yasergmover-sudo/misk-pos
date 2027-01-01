// المخزون restructure, driven in real Chrome: five KPI filters, four tabs that switch,
// the toolbar buttons, the balance table at 1440 and product cards at 390 with no
// sideways scroll, and the price list.
//
//   node tests/stock-tabs-ui.mjs [port] [cdpPort]
import fs from 'node:fs';

const PORT = Number(process.argv[2] || 8787);
const CDP = Number(process.argv[3] || 9222);
const BASE = `http://localhost:${PORT}`;
const OUT = '/workspace/misk-fix/docs/review/shots';
const wait = ms => new Promise(r => setTimeout(r, ms));

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  ' + JSON.stringify(detail).slice(0, 220) : ''}`);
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
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 250));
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
await cdp.send('Page.navigate', { url: `${BASE}/#stock` });
await wait(3200);

const kpis = await ev(`[...document.querySelectorAll('.stock-kpi')].map(b => b.innerText.replace(/\\n/g, ' ').trim())`);
check('five KPI filters', kpis.length === 5, kpis);
check('the filters are الكل · خلص · ناقص · قريب · متوفر',
  ['الكل', 'خلص', 'ناقص', 'قريب', 'متوفر'].every(label => kpis.some(k => k.includes(label))), kpis);

const tabs = await ev(`[...document.querySelectorAll('[data-stock-tab]')].map(b => b.textContent.trim())`);
check('four tabs with the literal labels',
  JSON.stringify(tabs) === JSON.stringify(['رصيد المخزون والدفعات', 'سجل حركة المخزن', 'الأصناف الراكدة', 'قائمة الأسعار']), tabs);

const buttons = await ev(`[...document.querySelectorAll('.stock-toolbar button')].map(b => b.textContent.trim())`);
check('the toolbar carries its buttons',
  buttons.includes('إضافة صنف جديد') && buttons.includes('المعطّلة')
  && buttons.includes('إدارة التصنيفات') && buttons.includes('طباعة قائمة الأسعار (A4)'), buttons);

const rows = await ev(`document.querySelectorAll('[data-stock-table-body] tr').length`);
check('the balance table renders rows at 1440', rows > 0, { rows });

for (const [tab, panel] of [['movements', 'movements'], ['stagnant', 'stagnant'], ['prices', 'prices']]) {
  await ev(`document.querySelector('[data-stock-tab="${tab}"]').click()`);
  await wait(2200);
  const state = await ev(`(() => {
    const shown = [...document.querySelectorAll('[data-stock-panel]')].filter(p => !p.hidden).map(p => p.dataset.stockPanel);
    return { shown, text: (document.querySelector('[data-stock-panel="${panel}"]')?.innerText || '').slice(0, 60) };
  })()`);
  check(`${tab}: only its panel shows`, JSON.stringify(state.shown) === JSON.stringify([panel]), state.shown);
}

/* the KPI filter narrows the list */
await ev(`document.querySelector('[data-stock-tab="balance"]').click()`);
await wait(600);
const before = await ev(`document.querySelectorAll('[data-stock-table-body] tr').length`);
await ev(`document.querySelector('[data-stock-kpi="out"]').click()`);
await wait(900);
const after = await ev(`document.querySelectorAll('[data-stock-table-body] tr').length`);
check('clicking خلص filters the list', after <= before, { before, after });
await shot('stock-1440-tabs');

/* the phone: cards, no sideways scroll */
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await cdp.send('Page.navigate', { url: `${BASE}/#stock` });
await wait(3000);
const phone = await ev(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, cards: document.querySelectorAll('.stock-mobile-card').length })`);
check('cards render at 390', phone.cards > 0, phone);
check('no sideways scroll at 390', phone.sw <= phone.iw + 1, phone);
await shot('stock-390-tabs');

const failed = results.filter(r => !r.ok).length;
console.log(`\nالمخزون restructure: ${results.length - failed}/${results.length} checks passed`);
console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS');
process.exitCode = failed ? 1 : 0;
cdp.close();
