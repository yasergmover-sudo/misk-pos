// 29 — فورم الصنف بيتفتح من الشاشة: «إضافة صنف جديد» و«تعديل صنف» من منيو الصف.
//   node tests/pending/29-product-form-reachable.mjs [port] [cdpPort]
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function connect(u){return new Promise((res,rej)=>{const ws=new WebSocket(u);let id=0;const p=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&p.has(m.id)){const{resolve:r,reject:rj}=p.get(m.id);p.delete(m.id);m.error?rj(new Error(JSON.stringify(m.error))):r(m.result);}};ws.onerror=rej;ws.onopen=()=>res({send(method,params={}){const i=++id;ws.send(JSON.stringify({id:i,method,params}));return new Promise((r,rj)=>{const t=setTimeout(()=>{p.delete(i);rj(new Error('timeout '+method));},20000);p.set(i,{resolve:v=>{clearTimeout(t);r(v);},reject:e=>{clearTimeout(t);rj(e);}});});},close:()=>ws.close()});});}
const PORT=Number(process.argv[2]||8795), CDP=Number(process.argv[3]||9345);
const t=await(await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
const cdp=await connect(t.find(x=>x.type==='page').webSocketDebuggerUrl);
await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
const ev=async(x,ap=false)=>{const r=await cdp.send('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:ap});if(r.exceptionDetails)return{__err:String(r.exceptionDetails).slice(0,200)};return r.result.value;};
const out=[]; const check=(n,ok,d)=>{out.push(ok);console.log(`${ok?'PASS':'FAIL'}  ${n}${d!==undefined?'  '+JSON.stringify(d).slice(0,200):''}`);};

await cdp.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
await cdp.send('Page.navigate',{url:`http://localhost:${PORT}/login.html`}); await wait(1000);
await ev(`fetch('/api/login',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'admin'})}).then(r=>r.status)`,true);
await cdp.send('Page.navigate',{url:`http://localhost:${PORT}/#stock`}); await wait(3500);
await ev(`window.alert=()=>{}; window.confirm=()=>true; window.prompt=()=>null;`);

// 1) إضافة صنف جديد
const before = await ev(`location.hash`);
await ev(`document.querySelector('[data-stock-add]').click()`); await wait(1200);
const addState = await ev(`({ hash: location.hash, dialog: !!document.querySelector('dialog'), inputs: document.querySelectorAll('dialog input, dialog select, dialog textarea').length })`);
check('«إضافة صنف جديد» بيفتح فورم الصنف', addState && addState.inputs > 0, addState);
check('مش بيروح على راوت products', !String(addState.hash).includes('products'), {before, after: addState.hash});
await ev(`document.querySelectorAll('dialog').forEach(d=>d.close&&d.close())`); await wait(400);

// 2) تعديل صنف من منيو الصف
await cdp.send('Page.navigate',{url:`http://localhost:${PORT}/#stock`}); await wait(2500);
const opened = await ev(`(async () => {
  const trigger = document.querySelector('[data-stock-menu-trigger]');
  if (!trigger) return 'no-trigger';
  trigger.click();
  await new Promise(r=>setTimeout(r,400));
  const edit = document.querySelector('[data-stock-action="edit"]');
  if (!edit) return 'no-edit';
  edit.click();
  await new Promise(r=>setTimeout(r,1200));
  const dlg = document.querySelector('dialog');
  return { dialog: !!dlg, inputs: document.querySelectorAll('dialog input, dialog select, dialog textarea').length };
})()`, true);
check('«تعديل صنف» في منيو الصف بيفتح الفورم', opened && opened.inputs > 0, opened);

console.log(`\nفورم الصنف: ${out.filter(Boolean).length}/${out.length}`);
console.log(out.every(Boolean) ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(0);
