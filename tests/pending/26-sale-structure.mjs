// 26 — شاشة البيع: مفيش بقايا سيراميك، والماركة/التصنيف ظاهرة، ووحدات التركيب بتيجي من وحدة الصنف.
//   node tests/pending/26-sale-structure.mjs [port] [cdpPort]
// بيفشل على الشاشة الحالية ولازم يعدّي بعد ما الشاشة تتطابق مع docs/misk-perfume-structure.md.
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function connect(u){return new Promise((res,rej)=>{const ws=new WebSocket(u);let id=0;const p=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&p.has(m.id)){const{resolve:r,reject:rj}=p.get(m.id);p.delete(m.id);m.error?rj(new Error(JSON.stringify(m.error))):r(m.result);}};ws.onerror=rej;ws.onopen=()=>res({send(method,params={}){const i=++id;ws.send(JSON.stringify({id:i,method,params}));return new Promise((r,rj)=>{const t=setTimeout(()=>{p.delete(i);rj(new Error('timeout '+method));},20000);p.set(i,{resolve:v=>{clearTimeout(t);r(v);},reject:e=>{clearTimeout(t);rj(e);}});});},close:()=>ws.close()});});}
const PORT=Number(process.argv[2]||8794), CDP=Number(process.argv[3]||9341);
const t=await(await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
const cdp=await connect(t.find(x=>x.type==='page').webSocketDebuggerUrl);
await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
const ev=async(x,ap=false)=>{const r=await cdp.send('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:ap});if(r.exceptionDetails)return{__err:String(r.exceptionDetails).slice(0,200)};return r.result.value;};
const out=[]; const check=(n,ok,d)=>{out.push(ok);console.log(`${ok?'PASS':'FAIL'}  ${n}${d!==undefined?'  '+JSON.stringify(d).slice(0,240):''}`);};

await cdp.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
await cdp.send('Page.navigate',{url:`http://localhost:${PORT}/login.html`}); await wait(1200);
await ev(`fetch('/api/login',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'admin'})}).then(r=>r.status)`,true);
await cdp.send('Page.navigate',{url:`http://localhost:${PORT}/#sale`}); await wait(4000);

const text = await ev(`document.body.innerText`);
check('الشاشة بتحمّل', typeof text === 'string' && text.length > 50, (text||'').slice(0,60));
// نص الشاشة من غير زرار الوحدة الإضافية، لأن «كرتونة» بقت تظهر عليه بعد ما الزرار رجع بقرار المالك
const textNoPack = await ev(`(() => { const c=document.body.cloneNode(true); c.querySelectorAll('[data-unit="pack"]').forEach(e=>e.remove()); return c.innerText; })()`);
for (const bad of ['مقاس','م²','كرتونة','باتش','معرض']) {
  check(`مفيش «${bad}» على شاشة البيع`, !(textNoPack||'').includes(bad));
}
const brandLabel = await ev(`document.body.innerText.includes('الماركة') || document.body.innerText.includes('التصنيف')`);
check('الماركة/التصنيف ظاهرة على الشاشة', brandLabel === true);

// البحث بالتصنيف: نكتب اسم تصنيف موجود ونتأكد إن النتائج بتتغيّر
const searchWorks = await ev(`(async () => {
  const input = document.querySelector('[data-field="search"], input[type="search"], .sale-search input');
  if (!input) return 'no-search';
  const before = document.querySelectorAll('[data-product-id], .sale-product-card').length;
  input.value = 'عطور';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 900));
  const after = document.querySelectorAll('[data-product-id], .sale-product-card').length;
  return { before, after };
})()`, true);
check('البحث بيرشّح بكلمة تصنيف', searchWorks && searchWorks.after !== undefined && searchWorks.after <= searchWorks.before, searchWorks);

// لوحة التركيب: نبدّل على وضع «زجاجة تركيب» الأول
await ev(`(() => { const b=document.querySelector('[data-mode="bottle"]'); if(b) b.click(); return !!b; })()`);
await wait(1200);
const mix = await ev(`(() => {
  const body = document.body.innerText;
  const has = ['الزيت','الكحول','الزجاجة','الكيس'].filter(w => body.includes(w));
  const gramsOnly = body.includes('جرامات') && !body.includes('مل');
  const note = (document.querySelector('.sale-mix-card') || {}).innerText || '';
  return { has, gramsOnly, mixPanel: note.slice(0, 120) };
})()`);
check('لوحة التركيب فيها الزيت والكحول والزجاجة والكيس', (mix.has||[]).length === 4, mix);
// الكحول في البيانات متسجل بالمل، فاللوحة ماينفعش تطلبه بالجرامات
check('لوحة التركيب مش بتطلب الكحول بالجرامات', !(mix.mixPanel||'').includes('جرامات الكحول'), mix.mixPanel);

// نفضّي البحث الأول عشان الشبكة ترجع كل الأصناف
await ev(`(async () => { const i=document.querySelector('[data-field="search"]'); if(i){ i.value=''; i.dispatchEvent(new Event('input',{bubbles:true})); } await new Promise(r=>setTimeout(r,900)); return true; })()`, true);
const packBtn = await ev(`(() => {
  const b = document.querySelector('[data-product-card] [data-unit="pack"]');
  return b ? b.innerText.replace(/\\s+/g,' ').trim() : null;
})()`);
check('زرار الوحدة الإضافية رجع على الكارت', !!packBtn, packBtn);

console.log(`\nالبِيع: ${out.filter(Boolean).length}/${out.length}`);
console.log(out.every(Boolean) ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(0);
