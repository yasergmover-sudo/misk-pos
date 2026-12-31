// Fix 4 — the sale discount must be recorded as a discount, and line prices
// must stay whole piasters. The client has to send gross prices plus the
// discount instead of folding the discount into each line price.
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, addProduct, check, summary, q, one } from './h.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const SRC_PATH = process.env.SALE_JS || path.join(ROOT, 'public/pages/sale.js');
const SRC = fs.readFileSync(SRC_PATH, 'utf8');

function slice(startMarker, endMarker) {
  const a = SRC.indexOf(startMarker);
  if (a < 0) throw new Error('missing marker: ' + startMarker);
  const b = SRC.indexOf(endMarker, a);
  if (b < 0) throw new Error('missing end marker: ' + endMarker);
  return SRC.slice(a, b);
}

// Pull the real functions out of sale.js and give them the module state they read.
const code = [
  slice('const moneyNumber', 'const fmt ='),
  slice('const roundMoney', 'const money ='),
  slice('function paidValue', '/* حساب إجماليات الفاتورة */'),
  slice('function totals', '/* خيارات المنتجات'),
  slice('function buildPayload', '/* فحص المخزون قبل الحفظ */')
].join('\n');

const stub = `
const parseNum = v => Number(v) || 0;
const numInput = (value, min = 0) => Math.max(min, parseNum(value));
let cart = [];
let discountMode = 'amount';
let discountValue = 0;
let paymentMode = 'cash';
let customerId = '';
let paidNow = '';
`;

const factory = new Function(`${stub}\n${code}\nreturn { set: (k, v) => { if (k === 'cart') cart = v; if (k === 'discountValue') discountValue = v; if (k === 'discountMode') discountMode = v; if (k === 'paymentMode') paymentMode = v; }, totals, buildPayload };`);
const mod = factory();

const { db, call, cookie } = await freshDb('04');
const P = addProduct(db, { name: 'عود', kind: 'resale', unit: 'قطعة', stock_qty: 10, cost_per_unit: 20, sale_price: 40 });

// 3 units at 40, invoice discount 10 -> total 110, discount 10, unit price 40.
mod.set('cart', [{ type: 'item', product_id: P, price: 40, qty: 3, unit_kind: 'base', cost: 20 }]);
mod.set('discountValue', 10);
mod.set('discountMode', 'amount');

const t = mod.totals();
const payload = mod.buildPayload();

check('client total is 110', t.total === 110, t);
check('payload carries discount = 10', payload.discount === 10, payload);
check('payload line prices stay gross (40)',
  payload.items.every(item => item.price === 40), payload.items);
check('payload lines + discount equal the invoice total',
  payload.items.reduce((s, i) => s + i.price * i.qty, 0) - (payload.discount || 0) === t.total,
  { payload });

// The server must store that discount and whole-piaster prices.
const sale = await call('POST', '/api/sales', { cookie, body: payload });
check('server accepts the client payload', sale.status === 200, { status: sale.status, body: sale.json });

const saleId = sale.json?.sale?.id || '';
const stored = saleId ? one(db, 'SELECT total, subtotal, discount FROM sales WHERE id = ?', saleId) : null;
check('stored subtotal 120', stored?.subtotal === 120, stored);
check('stored discount 10', stored?.discount === 10, stored);
check('stored total 110', stored?.total === 110, stored);

const line = saleId ? one(db, 'SELECT price, qty, line_total FROM sale_items WHERE sale_id = ?', saleId) : null;
check('stored unit price is whole piasters (40)', line?.price === 40, line);
check('stored line total 120', line?.line_total === 120, line);

// A percentage discount has to survive the same round trip.
mod.set('discountValue', 10);
mod.set('discountMode', 'percent');
const pct = mod.buildPayload();
const pctTotals = mod.totals();
check('percent payload carries the computed discount (12)',
  pct.discount === pctTotals.discount && pct.discount === 12, { pct, pctTotals });

summary('Fix 4 — sale discount');
