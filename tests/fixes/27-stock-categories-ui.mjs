// 27 — بانل إدارة التصنيفات في المتصفح: الزرار، القائمة بعدد الأصناف، إضافة، تسمية، وحذف مرفوض.
//   node tests/pending/27-stock-categories-ui.mjs [port] [cdpPort]
// بيفشل دلوقتي (مفيش بانل)، ولازم يعدّي بعد ما الكود ينزل.
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function connect(u){return new Promise((res,rej)=>{const ws=new WebSocket(u);let id=0;const p=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&p.has(m.id)){const{resolve:r,reject:rj}=p.get(m.id);p.delete(m.id);m.error?rj(new Error(JSON.stringify(m.error))):r(m.result);}};ws.onerror=rej;ws.onopen=()=>res({send(method,params={}){const i=++id;ws.send(JSON.stringify({id:i,method,params}));return new Promise((r,rj)=>{const t=setTimeout(()=>{p.delete(i);rj(new Error('timeout '+method));},20000);p.set(i,{resolve:v=>{clearTimeout(t);r(v);},reject:e=>{clearTimeout(t);rj(e);}});});},close:()=>ws.close()});});}
const PORT=Number(process.argv[2]||8795), CDP=Number(process.argv[3]||9345);
const t=await(await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
const cdp=await connect(t.find(x=>x.type==='page').webSocketDebuggerUrl);
await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
const ev=async(x,ap=false)=>{const r=await cdp.send('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:ap});if(r.exceptionDetails)return{__err:String(r.exceptionDetails).slice(0,240)};return r.result.value;};
const out=[]; const check=(n,ok,d)=>{out.push(ok);console.log(`${ok?'PASS':'FAIL'}  ${n}${d!==undefined?'  '+JSON.stringify(d).slice(0,240):''}`);};

async function login(user, pass) {
  await cdp.send('Page.navigate',{url:`http://localhost:${PORT}/login.html`}); await wait(1000);
  await ev(`fetch('/api/login',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:${JSON.stringify(user)},password:${JSON.stringify(pass)}})}).then(r=>r.status)`,true);
  await cdp.send('Page.navigate',{url:`http://localhost:${PORT}/#stock`}); await wait(3500);
  // البدائل دي لازم تتسجل قبل أي تفاعل، لأن alert الأصلي بيوقف الصفحة في هيدلس
  await ev(`window.__alerts=[]; window.alert=m=>window.__alerts.push(String(m)); window.confirm=()=>true; window.prompt=()=>null;`);
}

await cdp.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
await login('admin','admin');

const btn = await ev(`!!document.querySelector('[data-stock-categories]')`);
check('زرار «إدارة التصنيفات» موجود في الشريط', btn === true);

if (btn) {
  await ev(`document.querySelector('[data-stock-categories]').click()`); await wait(1200);
  const panel = await ev(`(() => {
    const p = document.querySelector('[data-stock-category-panel]');
    if (!p) return null;
    return { text: p.innerText.slice(0, 200), rows: p.querySelectorAll('[data-stock-category-id]').length };
  })()`);
  check('الزرار بيفتح بانل فيه صفوف تصنيفات', !!panel && panel.rows > 0, panel);

  const visible = await ev(`(() => {
    const p = document.querySelector('[data-stock-category-panel]');
    if (!p) return null;
    const r = p.getBoundingClientRect();
    const cs = getComputedStyle(p);
    return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), vw: window.innerWidth, opacity: cs.opacity, transform: cs.transform };
  })()`);
  check('البانل ظاهر جوه الشاشة مش برهها', !!visible && visible.width > 0 && visible.left >= -1 && visible.right <= visible.vw + 1, visible);

  const withCounts = await ev(`(() => {
    const p = document.querySelector('[data-stock-category-panel]');
    if (!p) return null;
    const first = p.querySelector('[data-stock-category-id]');
    return first ? first.innerText.replace(/\\s+/g,' ').trim().slice(0,60) : null;
  })()`);
  check('كل صف فيه اسم التصنيف وعدد الأصناف', !!withCounts && /[0-9]/.test(withCounts || ''), withCounts);

  // إضافة
  const added = await ev(`(async () => {
    const p = document.querySelector('[data-stock-category-panel]');
    const form = p && p.querySelector('[data-stock-category-add-form]');
    const input = form && form.querySelector('input[name="name"]');
    if (!input) return 'no-input';
    input.value = 'تصنيف تجريبي';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (form.requestSubmit) form.requestSubmit();
    else {
      const b = p.querySelector('[data-stock-category-add]');
      if (b) b.click(); else return 'no-submit';
    }
    await new Promise(r => setTimeout(r, 1500));
    const fresh = document.querySelector('[data-stock-category-panel]');
    return fresh ? fresh.innerText.includes('تصنيف تجريبي') : 'panel-gone';
  })()`, true);
  check('إضافة تصنيف جديد بتظهر في البانل', added === true, added);

  // حذف تصنيف مستخدم لازم يترفض برسالة فيها العدد
  const delUsed = await ev(`(async () => {
    const p = document.querySelector('[data-stock-category-panel]');
    if (!p) return 'panel-gone';
    const row = [...p.querySelectorAll('[data-stock-category-id]')].find(r => /عطور/.test(r.innerText));
    if (!row) return 'no-used-row';
    const del = row.querySelector('[data-stock-category-delete]');
    if (!del) return 'no-delete';
    del.click();
    await new Promise(r => setTimeout(r, 1200));
    const text = (document.querySelector('[data-stock-category-panel]')).innerText;
    return { refused: /مش|مينفع|مستخدم|\\d/.test(text), text: text.slice(0,120) };
  })()`, true);
  check('حذف تصنيف مستخدم بيترفض برسالة', !!delUsed && delUsed.refused === true, delUsed);
}

// الكاشير مايشوفش الزرار
await login('cashier1','admin');
const cashierSees = await ev(`!!document.querySelector('[data-stock-categories]')`);
check('الكاشير مابيشوفش زرار التصنيفات', cashierSees === false);

console.log(`\nالتصنيفات (واجهة): ${out.filter(Boolean).length}/${out.length}`);
console.log(out.every(Boolean) ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(0);
