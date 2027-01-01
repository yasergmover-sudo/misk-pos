// 25 — عيبان على المسك 2: سجل الحركة فاضي على الموبايل، وخلفية شفافة بتقفل الصفحة بعد التستر.
// يتشغل على dev-server وعلى كروم بـCDP:  node tests/pending/25-mobile-movements-and-backdrop.mjs [port] [cdpPort]
// بيفشل على الكود الحالي، ولازم يعدّي بعد الإصلاح.

const wait=ms=>new Promise(r=>setTimeout(r,ms));
function connect(u){return new Promise((res,rej)=>{const ws=new WebSocket(u);let id=0;const p=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&p.has(m.id)){const{resolve:r,reject:rj}=p.get(m.id);p.delete(m.id);m.error?rj(new Error(JSON.stringify(m.error))):r(m.result);}};ws.onerror=rej;ws.onopen=()=>res({send(method,params={}){const i=++id;ws.send(JSON.stringify({id:i,method,params}));return new Promise((r,rj)=>{const t=setTimeout(()=>{p.delete(i);rj(new Error('timeout '+method));},20000);p.set(i,{resolve:v=>{clearTimeout(t);r(v);},reject:e=>{clearTimeout(t);rj(e);}});});},close:()=>ws.close()});});}
const PORT=Number(process.argv[2]||8792), CDP=Number(process.argv[3]||9335);
const t=await(await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
const cdp=await connect(t.find(x=>x.type==='page').webSocketDebuggerUrl);
await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
const ev=async(x,ap=false)=>{const r=await cdp.send('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:ap});if(r.exceptionDetails)return{__err:String(r.exceptionDetails).slice(0,200)};return r.result.value;};
const out=[]; const check=(n,ok,d)=>{out.push(ok);console.log(`${ok?'PASS':'FAIL'}  ${n}${d!==undefined?'  '+JSON.stringify(d).slice(0,220):''}`);};
await cdp.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true});
await cdp.send('Page.navigate',{url:`http://localhost:${PORT}/login.html`}); await wait(1200);
await ev(`fetch('/api/login',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'admin'})}).then(r=>r.status)`,true);
await cdp.send('Page.navigate',{url:`http://localhost:${PORT}/#stock`}); await wait(4000);

// حارس انحدار: تبويب الرصيد لازم يفضل بيرسم كروت على الموبايل بعد أي تعديل في البانلز
await ev(`document.querySelector('[data-stock-tab="balance"]')?.click()`); await wait(1200);
const bal = await ev(`(() => {
  const panel=document.querySelector('[data-stock-panel="balance"]');
  const cards=panel.querySelectorAll('.stock-mobile-card').length;
  const list=panel.querySelector('.stock-mobile-list');
  return {cards, listDisplay: list ? getComputedStyle(list).display : 'none'};
})()`);
check('كروت الرصيد على الموبايل لسه ظاهرة', bal.cards > 0 && bal.listDisplay !== 'none', bal);

// DEFECT 2: movements on mobile
await ev(`document.querySelector('[data-stock-tab="movements"]')?.click()`); await wait(1500);
const mov = await ev(`(() => {
  const panel=document.querySelector('[data-stock-panel="movements"]');
  const tableWrap=panel.querySelector('.stock-table-scroll');
  const cards=panel.querySelectorAll('.stock-mobile-card').length;
  return {visibleText: panel.innerText.trim().slice(0,80), tableDisplay: tableWrap ? getComputedStyle(tableWrap).display : 'none', cards};
})()`);
check('سجل الحركة على الموبايل بيعرض كروت مش جدول مخفي', (mov.visibleText||'').length > 0 && mov.cards > 0 && mov.tableDisplay === 'none', mov);
// DEFECT 1: tester backdrop
await ev(`document.querySelector('[data-stock-tab="balance"]')?.click()`); await wait(1000);
await ev(`(() => { const rows=[...document.querySelectorAll('tbody tr')]; const row=rows.find(r=>r.textContent.includes('صنف متوفر')); if(!row) return 'no-row'; const t=row.querySelector('[data-stock-menu-trigger]'); if(t) t.click(); return 'ok'; })()`);
await wait(700);
await ev(`(() => { const b=document.querySelector('[data-stock-action="tester"]'); if(b) b.click(); return !!b; })()`);
await wait(900);
await ev(`(() => { const i=document.querySelector('[data-stock-tester-qty]'); if(i){i.value='1'; i.dispatchEvent(new Event('input',{bubbles:true}));} const f=document.querySelector('[data-stock-tester-form]'); if(f) f.requestSubmit(); return 'sent'; })()`);
await wait(2500);
const after = await ev(`(() => {
  const host=document.querySelector('[data-stock-drawer-host]');
  const backdrops=[...host.querySelectorAll('.stock-drawer-backdrop')].map(b=>({display:getComputedStyle(b).display, op:getComputedStyle(b).opacity, z:getComputedStyle(b).zIndex, w:b.getBoundingClientRect().width}));
  const el=document.elementFromPoint(195, 400);
  return {backdrops, topElement: el ? el.className || el.tagName : 'none'};
})()`);
check('مفيش خلفية شفافة فاضلة بعد التستر', (after.backdrops||[]).length === 0, after);
console.log(`RESULT: ${out.every(Boolean)?'PASS':'FAIL'} (${out.filter(Boolean).length}/${out.length})`);
cdp.close(); process.exit(0);
