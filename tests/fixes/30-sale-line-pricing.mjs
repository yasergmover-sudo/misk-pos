// 30 — سعر معدّل وخصم سطر: السيرفر بيحسب صافي السطر والإجماليات بنفسه ويحفظها.
//   node tests/pending/30-sale-line-pricing.mjs [port] [dbPath]
import { DatabaseSync } from 'node:sqlite';
import { seedFixtures } from '../fixtures/seed.mjs';
const PORT = Number(process.argv[2] || 8795);
const DB = process.argv[3] || process.env.MISK_DB || '/tmp/misk-repro2.sqlite';
const base = `http://localhost:${PORT}`;
const out = [];
const check = (n, ok, d) => { out.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d !== undefined ? '  ' + JSON.stringify(d).slice(0, 220) : ''}`); };

// فيكستشر: التست محتاج صنف برصيد ≥ 2 — القاعدة الطازة من دامب الإنتاج مفيهاش أصناف.
seedFixtures(DB);
const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin' }) });
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
const state = await (await fetch(`${base}/api/state`, { headers: { cookie } })).json();
const product = (state.products || []).find(p => p.kind === 'resale' && p.stock_qty >= 2) || (state.products || []).find(p => p.stock_qty >= 2);
check('فيه صنف متاح للبيع', !!product, product && { id: product.id, stock: product.stock_qty, price: product.sale_price });
if (!product) { console.log('RESULT: FAIL — مفيش صنف برصيد كفاية بعد الفيكستشر'); process.exit(1); }

const editedPrice = 100;
const qty = 2;
const lineDiscount = 15;

const res = await fetch(`${base}/api/sales`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', cookie },
  body: JSON.stringify({
    items: [{ type: 'item', product_id: product.id, price: editedPrice, qty, unit: 'base', discount: { mode: 'amount', value: lineDiscount } }],
    discount: 0,
    payment_method: 'cash'
  })
});
const body = await res.json().catch(() => ({}));
check('الفاتورة اتحفظت', res.status === 200 && !!body.sale, { status: res.status, error: body.error });

const sale = body.sale || {};
const expectedNet = editedPrice * qty - lineDiscount;
check('الإجمالي = (السعر المعدّل × الكمية) − خصم السطر', Number(sale.total) === expectedNet, { total: sale.total, expected: expectedNet });
const db = new DatabaseSync(DB);
const saleRow = db.prepare('SELECT subtotal, total, discount, line_discount_total FROM sales WHERE id = ?').get(sale.id);
check('subtotal محفوظ قبل خصم السطر', saleRow && Number(saleRow.subtotal) === editedPrice * qty, saleRow && { subtotal: saleRow.subtotal });
check('line_discount_total محفوظ', saleRow && Number(saleRow.line_discount_total) === lineDiscount, saleRow && { ldt: saleRow.line_discount_total });
const line = db.prepare('SELECT price, qty, line_total, discount_mode, discount_value, line_discount, net_line_total, size_ml FROM sale_items WHERE sale_id = ?').get(sale.id);
check('السطر محفوظ بسعر الكاشير المعدّل', line && Number(line.price) === editedPrice, line && { price: line.price });
check('خصم السطر محفوظ بالوضع والقيمة', line && line.discount_mode === 'amount' && Number(line.discount_value) === lineDiscount, line && { mode: line.discount_mode, value: line.discount_value });
check('صافي السطر محفوظ', line && Number(line.net_line_total) === expectedNet, line && { net: line.net_line_total, line_total: line.line_total });
db.close();

console.log(`\nسعر وخصم السطر: ${out.filter(Boolean).length}/${out.length}`);
console.log(out.every(Boolean) ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(0);
