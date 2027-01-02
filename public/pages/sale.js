import { noun } from '/js/plural.js';

// public/pages/sale.js

import { parseNum, toLatinDigits } from '/js/number-input.js';
import { isManager, hasPermission } from '/js/role.js';
import { headline, quantity } from '../js/money.js';

let root = null;
let data = null;
let cart = [];
let mode = 'item';
let discountMode = 'amount';
let discountValue = 0;
let adminPassword = '';
let pendingPayload = null;
let busy = false;
let lastResult = null;
let message = '';
let messageType = 'error';
let stockProblems = [];
let paymentMode = 'cash';
let customerId = '';
let savedBlends = [];
let paidNow = '';
let saleRequestKey = '';

let mobileMode = 'items';
let lastAddedProductId = null;
let renderToken = 0;

/* [البند ٢] بافر المسح (الباركود) — بيتملى من event.code مش event.key
   عشان يشتغل مع الكيبورد العربي في ويندوز */
let scanBuffer = '';
let scanLastTime = 0;
let scanStartTime = 0;

/* [البند ٣] صوت الإضافة/الفشل — WebAudio، مفيش ملفات صوت، وبيتبني أول مرة بس */
let audioCtx = null;
let lastSoundAt = 0;

/* [البند ٤] تراجع بدل تأكيد — حذف سطر أو تفريغ الفاتورة يرجعوا بشريط «تراجع» ٧ ثواني */
let undoAction = null;
let undoTimer = null;
let clearConfirm = false;
let mountedContainer = null;

const moneyNumber = value => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const fmt = value => headline(moneyNumber(value));

const fmtQty = value => quantity(moneyNumber(value));

const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
})[ch]);

const normalize = value => String(value ?? '')
  .normalize('NFD')
  .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
  .replace(/[أإآ]/g, 'ا')
  .replace(/ى/g, 'ي')
  .replace(/ة/g, 'ه')
  .trim()
  .toLowerCase();

const products = () => Array.isArray(data?.products) ? data.products : [];

const productById = id => products().find(p => String(p.id) === String(id));

const productCost = product => moneyNumber(product?.cost_per_unit);

const productName = product => product?.name || 'صنف';

const isReadyProduct = product =>
  ['resale', 'mixed'].includes(product?.kind) &&
  Number(product?.active ?? 1) !== 0;

const oilProducts = () => products().filter(p => p.kind === 'oil');

const bottleProducts = () => products().filter(p => p.kind === 'bottle');

const bagProduct = () =>
  products().find(p => normalize(p.name) === 'كيس') || null;

const alcoholProduct = () =>
  products().find(p => normalize(p.name) === 'كحول') || null;

const currency = () => data?.settings?.currency || '';

/* الضريبة: المفتاح هو اللي بيحدد، والنسبة رقم 0..100 */
function taxConfig() {
  const settings = data?.settings || {};
  const raw = String(settings.tax_enabled ?? '').trim().toLowerCase();
  const enabled = raw === '1' || raw === 'true';
  const rate = Number(String(settings.tax_rate ?? '').trim());
  const safeRate = Number.isFinite(rate) && rate > 0 && rate <= 100 ? rate : 0;

  return { enabled: enabled && safeRate > 0, rate: safeRate };
}

const customers = () => Array.isArray(data?.customers) ? data.customers : [];

const numInput = (value, min = 0) => {
  const parsed = parseNum(value);
  return Math.max(min, parsed);
};

const numInputLegacy = (value, min = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, n) : min;
};

const roundMoney = value =>
  Math.round((moneyNumber(value) + Number.EPSILON) * 100) / 100;

const money = value => `${fmt(value)} ${esc(currency())}`;

function paintRemaining(total, paid) {
  const host = root?.querySelector('.n-remaining');
  const amount = root?.querySelector('[data-total="remaining"]');
  if (!host || !amount) return;

  const diff = roundMoney(paid - total);
  const isShort = diff < -0.005;
  const change = changeDue(total);
  const hasChange = change > 0;

  /* لو الكاشير كتب أكتر من الإجمالي، الخانة الكبيرة بتعرض المرتجع —
     ده الرقم اللي محتاج يشوفه وهو بيسلم الباقي. */
  amount.textContent = money(hasChange ? change : Math.max(0, total - paid));

  const word = host.querySelector('.n-remaining-word');
  if (word) {
    word.textContent = isShort ? 'ناقص' : hasChange ? 'المرتجع' : 'مظبوط';
  }

  host.classList.toggle('is-bad', isShort);
  host.classList.toggle('is-ok', !isShort && !hasChange);
  host.classList.toggle('is-change', hasChange);
}

/* المرتجع للعميل: من الرقم اللي الكاشير كتبه قبل ما يتقص على إجمالي الفاتورة.
   ده سطر عرض بس — اللي بيتخزن هو المقصوص (paidValue). */
function changeDue(total) {
  /* سلة فاضية = مفيش فاتورة، فمفيش مرتجع يتعرض */
  if (!(total > 0)) return 0;

  const typed = paidTypedValue();

  if (typed == null) return 0;

  const change = roundMoney(typed - total);

  return change > 0.005 ? change : 0;
}

/* اللي الكاشير كتبه بالظبط، من غير قص على الإجمالي */
function paidTypedValue() {
  const raw = String(paidNow ?? '').trim();
  if (!raw) return null;

  const value = numInput(raw);

  return Number.isFinite(value) ? roundMoney(Math.max(0, value)) : null;
}

function paidValue(total) {
  const typed = paidTypedValue();

  if (typed == null) return roundMoney(total);

  return roundMoney(Math.min(total, Math.max(0, typed)));
}

/* حساب إجماليات الفاتورة */

function totals() {
  const before = roundMoney(cart.reduce((sum, line) => {
    const gross = roundMoney(line.price * line.qty);

    const lineDiscount = roundMoney(Math.min(
      gross,
      line.discount_mode === 'percent'
        ? gross * Math.min(100, Math.max(0, Number(line.discount_value) || 0)) / 100
        : Math.max(0, Number(line.discount_value) || 0)
    ));

    return sum + Math.max(0, gross - lineDiscount);
  }, 0));

  let discount = discountMode === 'percent'
    ? before * Math.min(100, Math.max(0, discountValue)) / 100
    : Math.max(0, discountValue);

  discount = roundMoney(Math.min(before, discount));

  const total = roundMoney(Math.max(0, before - discount));

  const cost = cart.reduce(
    (sum, line) => sum + line.cost * line.qty * (line.factor || 1),
    0
  );

  const tax = taxConfig();
  const taxAmount = tax.enabled ? roundMoney(Math.round(total * tax.rate) / 100) : 0;

  return {
    before,
    discount,
    total,
    taxRate: tax.enabled ? tax.rate : 0,
    taxAmount,
    grandTotal: roundMoney(total + taxAmount),
    cost: roundMoney(cost),
    profit: roundMoney(total - cost)
  };
}

/* خيارات المنتجات والعملاء */

function optionList(list, selected = '') {
  return list.map(p => `
    <option value="${esc(p.id)}"
      ${String(p.id) === String(selected) ? 'selected' : ''}>
      ${esc(productName(p))}
    </option>
  `).join('');
}

function customerOptions() {
  return customers().map(customer => `
    <option value="${esc(customer.id)}"
      ${String(customerId) === String(customer.id) ? 'selected' : ''}>
      ${esc(customer.name)}
    </option>
  `).join('');
}

/* تحديد حالة رصيد الصنف */

function stockStatus(product) {
  const stock = moneyNumber(product.stock_qty);

  if (stock <= 0) {
    return {
      className: 'is-empty',
      label: 'نفد الرصيد'
    };
  }

  return {
    className: 'is-available',
    label: `متاح ${fmtQty(stock)}`
  };
}

/* كارت الصنف */

function productCard(product) {
  const stock = stockStatus(product);
  const added = String(lastAddedProductId) === String(product.id);
  const name = productName(product);

  const sizeLabel = Number(product.size_ml) > 0
    ? `${fmt(product.size_ml)} مل`
    : '';

  const metaParts = [];
  if (String(product.manufacturer || '').trim()) {
    metaParts.push(esc(product.manufacturer));
  }
  if (String(product.category || '').trim()) {
    metaParts.push(esc(product.category));
  }
  const metaLine = metaParts.join(' · ');

  const initials = name
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part.charAt(0))
    .join('') || '؟';

  const thumb = product.image_key && product.rev
    ? `<span class="n-pcard-thumb"><img src="/img/${encodeURIComponent(product.id)}?v=${encodeURIComponent(product.rev)}" alt="" loading="lazy" width="64" height="64"></span>`
    : `<span class="n-pcard-thumb n-pcard-thumb--mono" aria-hidden="true">
         <svg viewBox="0 0 24 24" width="26" height="26" fill="none"
           stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
           <path d="M9.6 2.6h4.8v2.6a2.4 2.4 0 0 1-.6 1.6l-.6.7a2.4 2.4 0 0 0-.6 1.6v.4"></path>
           <rect x="6.6" y="9.4" width="10.8" height="12" rx="3.2"></rect>
           <path d="M9.2 13.2h5.6"></path>
         </svg>
       </span>`;

  return `
    <article class="n-pcard ${added ? 'is-added' : ''}"
      data-product-card="${esc(product.id)}">

      <button type="button"
        class="n-pcard-main"
        data-action="add-item"
        data-product-id="${esc(product.id)}"
        data-unit="base"
        aria-label="إضافة ${esc(name)} للسلة">

        ${thumb}

        <strong class="n-pcard-name">${esc(name)}</strong>

        ${(sizeLabel || metaLine) ? `<span class="n-pcard-meta">
          ${sizeLabel ? `<span class="n-pcard-size">${sizeLabel}</span>` : ''}
          ${metaLine ? `<span class="n-pcard-cat">${metaLine}</span>` : ''}
        </span>` : ''}

        <span class="n-pcard-price-row">
          <strong class="n-pcard-price">${fmt(product.sale_price)}</strong>
          <span class="n-pcard-unit">ج.م</span>
        </span>

        <span class="n-chips">
          <span class="n-chip n-chip-stock ${stock.className}">
            ${esc(stock.label)}
          </span>
        </span>
      </button>

      ${Number(product.pack_factor) > 0 && String(product.pack_unit || '').trim() ? `
        <button type="button"
          class="n-pack-action"
          data-action="add-item"
          data-product-id="${esc(product.id)}"
          data-unit="pack">
          ${esc(product.pack_unit)} · ${fmt(product.pack_price)} ${esc(currency())}
        </button>
      ` : ''}
    </article>
  `;
}

/* شبكة الأصناف ونتائج البحث */

function renderProducts(list = null) {
  const ready = products().filter(isReadyProduct);
  const shown = list || ready;

  if (!shown.length) {
    return `
      <div class="n-empty">
        <img src="/icons/bottle.webp" alt="" width="24" height="24">
        <h3 class="n-empty-title">
          ${ready.length ? 'لا توجد نتائج مطابقة' : 'لا توجد أصناف جاهزة'}
        </h3>
        <p class="n-empty-description">
          ${ready.length
            ? 'جرّب البحث باسم صنف آخر.'
            : 'أضف منتجات من صفحة المنتجات لتبدأ البيع.'}
        </p>
        <div class="n-empty-shortcuts">
          <span>F4 للباركود</span>
          <span>F5 أو / للبحث</span>
          <span>Enter لإضافة أول نتيجة</span>
        </div>
      </div>
    `;
  }

  return `
    <div class="n-pgrid" data-role="products-grid"
      style="display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,190px),1fr));gap:12px;align-items:stretch">
      ${shown.map(productCard).join('')}
    </div>
  `;
}

function renderTools() {
  return `
    <div class="n-tools">
      <label class="n-tools-search">
        <input type="search"
          data-field="search"
          placeholder="ابحث بالاسم أو الماركة/التصنيف..."
          autocomplete="off"
          aria-label="البحث عن صنف بالاسم أو الماركة والتصنيف">
      </label>

      <label class="n-tools-barcode">
        <input type="text"
          data-field="barcode"
          dir="ltr"
          inputmode="text"
          autocomplete="off"
          spellcheck="false"
          placeholder="الباركود"
          aria-label="قراءة الباركود">
      </label>

      <div class="n-mode-switch" aria-label="نوع البيع">
        <button type="button"
          data-action="mode"
          data-mode="item"
          aria-pressed="${mode === 'item'}"
          class="${mode === 'item' ? 'active' : ''}">
          صنف جاهز
        </button>

        <button type="button"
          data-action="mode"
          data-mode="bottle"
          aria-pressed="${mode === 'bottle'}"
          class="${mode === 'bottle' ? 'active' : ''}">
          زجاجة تركيب
        </button>
      </div>
    </div>

    <div class="n-shortcuts">
      <span><kbd>F1</kbd> مساعدة</span>
      <span><kbd>F2</kbd> حفظ</span>
      <span><kbd>F3</kbd> تفريغ</span>
      <span><kbd>F4</kbd> باركود</span>
      <span><kbd>F5</kbd> بحث</span>
      <span><kbd>F6</kbd> تبديل نوع البيع</span>
    </div>
  `;
}

function renderBottleBuilder() {
  const oils = oilProducts();
  const bottles = bottleProducts();
  const bag = bagProduct();
  const alcohol = alcoholProduct();
  const canManageBlends = hasPermission('blends.manage');

  const oilUnit = String(oils[0]?.unit || '').trim();
  const alcoholUnit = String(alcohol?.unit || '').trim();

  return `
    <section class="sale-mix-card">
      <h2 class="sale-mix-title">تركيب زجاجة جديدة</h2>

      <div class="sale-mix-fields">
        <label class="sale-field">
          <span>اسم التركيبة</span>
          <input type="text"
            data-field="blend-name"
            maxlength="120"
            autocomplete="off"
            value="">
        </label>

        <label class="sale-field">
          <span>الزيت</span>
          <select data-field="oil" class="sale-select">
            <option value="">اختر الزيت</option>
            ${optionList(oils)}
          </select>
        </label>

        <label class="sale-field">
          <span data-role="oil-quantity-label">
            ${oilUnit ? `${esc(oilUnit)} الزيت` : 'الكمية'}
          </span>
          <input type="text"
            inputmode="decimal"
            dir="ltr"
            data-field="oil-grams"
            value="10">
        </label>

        <label class="sale-field">
          <span>الزجاجة</span>
          <select data-field="bottle" class="sale-select">
            <option value="">اختر الزجاجة</option>
            ${optionList(bottles)}
          </select>
        </label>

        <label class="sale-field">
          <span data-role="alcohol-quantity-label">
            ${alcoholUnit ? `${esc(alcoholUnit)} الكحول` : 'الكمية'}
          </span>
          <input type="text"
            inputmode="decimal"
            dir="ltr"
            data-field="alcohol-grams"
            value="0">
        </label>

        <label class="sale-field">
          <span>سعر البيع</span>
          <input type="text"
            inputmode="decimal"
            dir="ltr"
            data-field="bottle-price"
            value="0">
        </label>
      </div>

      <div class="n-chips" style="margin-top:12px">
        <span class="n-chip">
          الكيس: ${bag ? esc(productName(bag)) : 'غير موجود'}
        </span>
        <span class="n-chip">
          الكحول: ${alcohol ? esc(productName(alcohol)) : 'غير موجود'}
        </span>
      </div>

      ${!bag || !alcohol ? `
        <div class="sale-message sale-message-warning" role="status">
          وضع زجاجة التركيب يحتاج صنفين في البيانات: كيس وكحول.
          أضفهما من صفحة المنتجات، ثم أعد المحاولة.
        </div>
      ` : ''}

      <div class="sale-mix-cost">
        <span>تكلفة التركيب</span>
        <strong data-role="bottle-cost">${money(0)}</strong>
      </div>

      <button type="button"
        class="sale-primary"
        data-action="add-bottle"
        ${!bag || !alcohol || !oils.length || !bottles.length ? 'disabled' : ''}>
        إضافة للسلة
      </button>

      ${canManageBlends ? `
        <button type="button"
          class="sale-primary"
          data-action="save-blend">
          حفظ للعميل
        </button>
      ` : ''}

      ${savedBlends.length ? `
        <div class="sale-saved-blends">
          <h3>تركيبات العميل المحفوظة</h3>
          ${savedBlends.map(blend => `
            <div class="sale-saved-blend">
              <span>${esc(blend.name)}</span>
              <button type="button"
                data-action="load-blend"
                data-blend-id="${blend.id}">
                تحميل
              </button>
              ${canManageBlends ? `
                <button type="button"
                  data-action="delete-blend"
                  data-blend-id="${blend.id}">
                  مسح
                </button>
              ` : ''}
            </div>
          `).join('')}
        </div>
      ` : ''}
    </section>
  `;
}

/* سطر صنف داخل الفاتورة */

function renderCartLine(line, index) {
  const gross = roundMoney(line.price * line.qty);
  const lineDiscount = roundMoney(Math.min(
    gross,
    line.discount_mode === 'percent'
      ? gross * Math.min(100, Math.max(0, Number(line.discount_value) || 0)) / 100
      : Math.max(0, Number(line.discount_value) || 0)
  ));
  const lineTotal = roundMoney(Math.max(0, gross - lineDiscount));

  const size = line.type === 'bottle'
    ? line.bottle_size_ml
    : line.size_ml;

  const sizeText = (size != null && Number(size) > 0)
    ? `· ${fmtQty(size)} مل`
    : '';

  const isBottle = line.type === 'bottle';

  const product = products().find(p => String(p.id) === String(line.product_id));
  const st = product ? stockStatus(product) : null;
  const locChip = isBottle
    ? '<span class="n-chip">تركيب</span>'
    : (st ? `<span class="n-chip ${st.className}">${esc(st.label)}</span>` : '');

  const discountValue = String(line.discount_value ?? 0);
  const discountMode = line.discount_mode === 'percent' ? 'percent' : 'amount';

  const canLinePrice = hasPermission('line_price');
  const canLineDiscount = hasPermission('line_discount');
  const priceLocked = !isBottle && !canLinePrice;
  const discountLocked = !canLineDiscount;
  const lockHint = priceLocked && discountLocked
    ? 'تغيير السعر والخصم متاح للمدير فقط'
    : priceLocked
      ? 'تغيير السعر متاح للمدير فقط'
      : discountLocked
        ? 'خصم الصنف متاح للمدير فقط'
        : '';

  const isNew = String(lastAddedProductId) === String(line.product_id);

  return `
    <div class="cl${isNew ? ' is-new' : ''}" data-index="${index}">
      <div class="cl-row">
        <span class="cl-name">${esc(line.name)} ${sizeText ? `<span class="muted">${sizeText}</span>` : ''}</span>

        <div class="qty-ctl">
          <button type="button" data-action="qty-down" data-index="${index}" aria-label="تقليل">−</button>
          <input type="text" inputmode="decimal" dir="ltr"
            data-field="cart-qty" data-index="${index}"
            value="${fmtQty(line.qty)}" aria-label="الكمية">
          <button type="button" data-action="qty-up" data-index="${index}" aria-label="زيادة">+</button>
        </div>

        <span class="cl-amt">${money(lineTotal)}</span>

        <details class="cl-more">
          <summary aria-label="خيارات السطر" title="خيارات السطر">⋯</summary>
          <div class="cl-extra">
            ${locChip}
            <label class="cl-field">
              <span>السعر</span>
              <input type="text" inputmode="decimal" dir="ltr"
                data-field="cart-price" data-index="${index}"
                value="${esc(String(line.price))}" class="input" aria-label="السعر"
                ${priceLocked ? 'disabled' : ''}>
            </label>
            <label class="cl-field">
              <span>خصم الصنف</span>
              <input type="text" inputmode="decimal" dir="ltr"
                data-field="cart-discount-value" data-index="${index}"
                value="${esc(discountValue)}" class="input" aria-label="خصم الصنف"
                ${discountLocked ? 'disabled' : ''}>
            </label>
            <select class="input" data-field="cart-discount-mode" data-index="${index}" aria-label="نوع الخصم" ${discountLocked ? 'disabled' : ''}>
              <option value="amount" ${discountMode === 'amount' ? 'selected' : ''}>مبلغ</option>
              <option value="percent" ${discountMode === 'percent' ? 'selected' : ''}>نسبة</option>
            </select>
            ${lockHint ? `<span class="cl-hint">${lockHint}</span>` : ''}
        <button type="button" class="cl-remove" data-action="remove" data-index="${index}">حذف السطر</button>
          </div>
        </details>


      </div>
    </div>
  `;
}

function renderCartList() {
  const items = Array.isArray(cart) ? cart : [];

  if (!items.length) {
    return `
      <div class="pos-empty">
        <div class="pos-empty-ico" aria-hidden="true">
          <img src="/icons/cart.webp" alt="" width="40" height="40">
        </div>
        <div class="pos-empty-t">الفاتورة فارغة</div>
        <div class="pos-empty-s">اختر صنفًا من اللوحة المقابلة لإضافته للفاتورة.</div>
        <ol class="pos-empty-steps">
          <li>اضغط على الصنف من اللوحة المقابلة</li>
          <li>عدّل الكمية أو الخصم لو محتاج</li>
          <li>اضغط «حفظ الفاتورة» (F2)</li>
        </ol>
        <div class="pos-empty-keys">
          <span><b>F2</b> حفظ</span>
          <span><b>F3</b> تفريغ</span>
          <span><b>F4</b> باركود</span>
        </div>
      </div>
    `;
  }

  return items.map(renderCartLine).join('');
}

/* خصم الفاتورة */

function renderDiscount() {
  return `
    <section class="sale-discount-block">
      <div class="sale-discount-heading">
        <strong>خصم</strong>
      </div>

      <div class="sale-discount-controls">
        <select data-field="discount-mode"
          class="sale-select"
          aria-label="نوع الخصم">
          <option value="amount"
            ${discountMode === 'amount' ? 'selected' : ''}>
            مبلغ
          </option>
          <option value="percent"
            ${discountMode === 'percent' ? 'selected' : ''}>
            نسبة مئوية
          </option>
        </select>

        <span class="sale-discount-value">
          <input type="text"
            data-field="discount-value"
            inputmode="decimal"
            dir="ltr"
            class="sale-input"
            value="${esc(toLatinDigits(String(discountValue)))}"
            aria-label="قيمة الخصم">
          <span class="sale-discount-unit" data-unit="amount" aria-hidden="true">ج.م</span>
          <span class="sale-discount-unit" data-unit="percent" aria-hidden="true">%</span>
        </span>
      </div>
    </section>
  `;
}

/* المجاميع */

/* حالة الفاتورة — نفس ترتيب أولويات صف «الحالة» في السيراميك (view-pos.js) */
function paymentStatus(t, paidOverride) {
  const net = roundMoney(Number(t.grandTotal) || 0);
  const paid = paidOverride === undefined
    ? paidValue(net)
    : roundMoney(Math.max(0, Number(paidOverride) || 0));
  const diff = roundMoney(paid - net);
  const hasCust = !!String(customerId || '').trim();
  const card = paymentMode === 'card';
  const empty = !(Array.isArray(cart) && cart.length);

  /* (١) فاتورة فاضية */
  if (empty) {
    return { text: 'الفاتورة فارغة — أضف صنفًا للبدء', tone: 'mute' };
  }

  /* (٢) خصم كامل ⇒ الصافي صفر */
  if (net <= 0.005) {
    return { text: 'خصم كامل (100%) — الصافي صفر', tone: 'warn' };
  }

  /* (٣) المدفوع أكبر من الصافي */
  if (diff > 0.005) {
    return card
      ? { text: `زيادة غير مسموحة بالبطاقة (الزيادة: ${money(diff)})`, tone: 'bad' }
      : { text: `مدفوعة — الباقي للعميل: ${money(diff)}`, tone: 'ok' };
  }

  /* (٤) مدفوعة بالكامل */
  if (Math.abs(diff) <= 0.005) {
    return { text: 'مدفوعة بالكامل (خالص)', tone: 'ok' };
  }

  /* (٥)(٦) المدفوع صفر */
  if (paid <= 0.005) {
    return hasCust
      ? { text: `آجل بالكامل على العميل: ${money(net)}`, tone: 'warn' }
      : { text: `المطلوب دفعه: ${money(net)} — أو اختر عميلًا للآجل`, tone: 'bad' };
  }

  /* (٧)(٨) مدفوع جزئي */
  const lack = money(-diff);

  return hasCust
    ? { text: `سداد جزئي — الناقص (متبقي آجل): ${lack}`, tone: 'warn' }
    : { text: `ناقص من المبلغ: ${lack} — العميل النقدي لا يقبل الآجل`, tone: 'bad' };
}

function renderStatusRow(t) {
  if (!(Array.isArray(cart) && cart.length)) return '';

  const status = paymentStatus(t);

  return `
    <div class="t-row n-status-row">
      <span>الحالة</span>
      <span class="n-status-pill is-${status.tone}" data-status="pill">${esc(status.text)}</span>
    </div>
  `;
}

/* البيل بيتحدّث لايف مع خانة المدفوع من غير إعادة رسم */
function refreshStatusPill(t, paid) {
  if (!root) return;

  const pill = root.querySelector('[data-status="pill"]');
  if (!pill) return;

  const status = paymentStatus(t, paid);
  pill.textContent = status.text;
  pill.className = `n-status-pill is-${status.tone}`;
}

/* [البند ٧] عدّاد الأصناف والقطع — جمع عربي صح: ١ صنف · ٢ صنفين · ٣-١٠ أصناف · ١١+ صنف */

function cartCountText() {
  const items = Array.isArray(cart) ? cart : [];
  const lines = items.length;
  const pieces = items.reduce(
    (sum, line) => sum + (Number(line.qty) || 0) * (Number(line.factor) || 1),
    0
  );

  const linesText = `${fmtQty(lines)} ${noun(lines, 'item')}`;
  const piecesText = `${fmtQty(pieces)} ${noun(pieces, 'piece')}`;

  return `${linesText} · ${piecesText}`;
}

function renderTotals() {
  const t = totals();
  const cartItems = Array.isArray(cart) ? cart : [];
  const hasItems = cartItems.length > 0;

  if (!hasItems) {
    return '';
  }

  const hasDiscount = Number(t.discount) > 0;
  const manager = isManager();

  const beforeRow = hasDiscount ? `
    <div class="t-row">
      <span>قبل الخصم</span>
      <span class="v" data-total="before">${money(t.before)}</span>
    </div>
  ` : '';

  const discountRow = hasDiscount ? `
    <div class="t-row is-discount">
      <span>الخصم</span>
      <span class="v" data-total="discount"><bdi class="num" dir="ltr">−${money(t.discount)}</bdi></span>
    </div>
  ` : '';

  const costRow = manager ? `
    <div class="t-row">
      <span>التكلفة</span>
      <span class="v" data-total="cost">${money(t.cost)}</span>
    </div>
  ` : '';

  const profitRow = manager ? `
    <div class="t-row">
      <span>الربح</span>
      <span class="v" data-total="profit">${money(t.profit)}</span>
    </div>
  ` : '';

  const tax = taxConfig();

  const netRow = tax.enabled ? `
    <div class="t-row">
      <span>الإجمالي قبل الضريبة</span>
      <span class="v" data-total="net">${money(t.total)}</span>
    </div>
  ` : '';

  const taxRow = tax.enabled ? `
    <div class="t-row is-tax">
      <span>الضريبة (${fmt(tax.rate)}٪)</span>
      <span class="v" data-total="tax">${money(t.taxAmount)}</span>
    </div>
  ` : '';

  return `
    <section class="totals">
        ${beforeRow}
        ${discountRow}
        ${costRow}
        ${profitRow}
        ${netRow}
        ${taxRow}
        <div class="t-row grand">
          <span>الإجمالي</span>
          <span class="v" data-total="total">${money(t.grandTotal)}</span>
        </div>
        ${renderStatusRow(t)}
    </section>
  `;
}

/* المدفوع الآن والفئات النقدية */

function quickPaymentValues(total) {
  const base = Math.max(0, roundMoney(total));

  const nearest = step => Math.ceil(base / step) * step;

  return [
    base,
    nearest(50),
    nearest(100),
    nearest(200),
    nearest(500)
  ].filter((value, index, array) =>
    array.findIndex(item => item === value) === index
  );
}

/* سطر «عليه»: الرقم الجديد بس، وتحته الفرق بالزيادة أو النقصان */
function debtDeltaText(delta) {
  const value = roundMoney(Number(delta) || 0);
  const sign = value < 0 ? '-' : '+';
  return `<bdi dir="ltr">${sign}${fmt(Math.abs(value))}</bdi> من الفاتورة دي`;
}

function renderDeferredPayment(t) {
  const paid = paidValue(t.grandTotal);
  const change = changeDue(t.grandTotal);
  const diff = roundMoney(paid - t.grandTotal);
  const isShort = diff < -0.005;
  const isOver = diff > 0.005;

  const hasChange = change > 0;

  const remainingDisplay = hasChange
    ? change
    : Math.max(0, t.grandTotal - paid);

  const remainingWord = isShort
    ? 'ناقص'
    : hasChange
      ? 'المرتجع'
      : 'مظبوط';

  const remainingTone = isShort ? 'is-bad' : hasChange ? 'is-change' : 'is-ok';

  const remaining = roundMoney(Math.max(0, t.grandTotal - paid));

  const cid = String(customerId || '').trim();
  const customer = cid ? customers().find(c => String(c.id) === cid) : null;
  const customerBalance = customer ? Number(customer.balance || 0) : 0;
  const showDebt = customer && remaining > 0;

  const prefilled = !String(paidNow ?? '').trim();

  return `
    <div class="n-deferred-payment">
      <div class="n-paid-now-head">
        <label class="n-paid-now-label" for="sale-paid-now">
          المدفوع
        </label>

        <input id="sale-paid-now"
          class="n-paid-now-input"
          type="text"
          inputmode="decimal"
          dir="ltr"
          data-field="paid-now"
          value="${esc(toLatinDigits(String(paidNow || paid)))}"
          placeholder="0">

        <button type="button"
          class="n-exact-payment${prefilled ? ' is-prefilled' : ''}"
          data-action="exact-payment"
          aria-pressed="${prefilled ? 'true' : 'false'}">
          المبلغ بالضبط
        </button>
      </div>

      <div class="n-quick-payments" aria-label="مبالغ دفع سريعة">
        ${quickPaymentValues(t.grandTotal).map(value => `
          <button type="button"
            data-action="quick-payment"
            data-value="${value}">
            ${fmt(value)}
          </button>
        `).join('')}
      </div>

      <div class="n-remaining ${remainingTone}" ${hasChange ? 'aria-label="المرتجع للعميل"' : ''}>
        <span class="n-remaining-word">${remainingWord}</span>
        <strong data-total="remaining">${money(remainingDisplay)}</strong>
      </div>

      ${showDebt ? `
        <div class="n-customer-debt">
          <span class="n-debt-label">عليه</span>
          <strong class="n-debt-value" data-total="customer-debt">${money(customerBalance + remaining)}</strong>
          <span class="n-debt-delta" data-total="debt-delta">${debtDeltaText(remaining)}</span>
        </div>
      ` : ''}
    </div>
  `;
}

/* سطر «عليه» بيتحدّث لايف مع خانة المدفوع من غير إعادة رسم الشاشة */

function refreshCustomerDebtRow(t, paid) {
  if (!root) return;

  const cid = String(customerId || '').trim();
  const customer = cid ? customers().find(c => String(c.id) === cid) : null;
  const left = roundMoney(Math.max(0, t.grandTotal - paid));
  const row = root.querySelector('.n-customer-debt');

  if (customer && left > 0) {
    const balance = Number(customer.balance || 0);
    const total = money(balance + left);
    const delta = debtDeltaText(left);

    if (row) {
      const value = row.querySelector('[data-total="customer-debt"]');
      const diff = row.querySelector('[data-total="debt-delta"]');
      if (value) value.textContent = total;
      if (diff) diff.innerHTML = delta;
      return;
    }

    const host = root.querySelector('.n-deferred-payment');
    if (!host) return;

    const created = document.createElement('div');
    created.className = 'n-customer-debt';

    const label = document.createElement('span');
    label.className = 'n-debt-label';
    label.textContent = 'عليه';

    const value = document.createElement('strong');
    value.className = 'n-debt-value';
    value.dataset.grandTotal = 'customer-debt';
    value.textContent = total;

    const diff = document.createElement('span');
    diff.className = 'n-debt-delta';
    diff.dataset.grandTotal = 'debt-delta';
    diff.innerHTML = delta;

    created.append(label, value, diff);
    host.appendChild(created);
    return;
  }

  if (row) row.remove();
}

/* رسائل المخزون */

function problemsHtml(problems) {
  if (!Array.isArray(problems) || !problems.length) return '';

  return `
    <div class="sale-message sale-message-warning" role="alert">
      <strong class="sale-message-title">
        المخزون غير كافٍ للأصناف التالية:
      </strong>

      <ul class="sale-message-list">
        ${problems.map(p => `
          <li>
            ${esc(p.name)}:
            متاح ${fmt(p.available)} ${esc(p.unit)}
            — مطلوب ${fmt(p.wanted)} ${esc(p.unit)}
          </li>
        `).join('')}
      </ul>
    </div>
  `;
}

/* كارت تجاوز المخزون بصلاحية الأدمن */

function renderAdminOverride() {
  if (!pendingPayload) return '';

  return `
    <section class="sale-admin-card">
      <h3 class="sale-admin-title">
        تأكيد البيع بصلاحية الأدمن
      </h3>

      <p class="sale-admin-description">
        المخزون غير كافٍ لبعض المنتجات.
        أدخل كلمة مرور الأدمن للمتابعة.
      </p>

      <label class="sale-field">
        <span>كلمة مرور الأدمن</span>
        <input type="password"
          class="sale-admin-input"
          data-field="admin-password"
          autocomplete="current-password"
          value="${esc(adminPassword)}">
      </label>

      <div class="sale-admin-actions">
        <button type="button"
          class="sale-primary"
          data-action="override"
          ${busy ? 'disabled' : ''}>
          تأكيد التجاوز والحفظ
        </button>

        <button type="button"
          class="sale-secondary"
          data-action="cancel-override"
          ${busy ? 'disabled' : ''}>
          إلغاء
        </button>
      </div>
    </section>
  `;
}

/* نتيجة حفظ الفاتورة */

function renderSavedResult() {
  if (!lastResult) return '';

  return `
    <section class="sale-saved-card">
      <h3 class="sale-saved-title">تم حفظ الفاتورة</h3>

      <div class="sale-saved-summary">
        <div class="sale-saved-item">
          <span>الإجمالي</span>
          <strong>${money(lastResult.grandTotal)}</strong>
        </div>

        <div class="sale-saved-item">
          <span>التكلفة</span>
          <strong>${money(lastResult.cost)}</strong>
        </div>

        <div class="sale-saved-item">
          <span>الربح</span>
          <strong>${money(lastResult.profit)}</strong>
        </div>
      </div>

      <button type="button"
        class="sale-primary"
        data-action="new-sale">
        فاتورة جديدة
      </button>
    </section>
  `;
}

/* [البند ٤] التراجع */

function clearUndo() {
  if (undoTimer) {
    clearTimeout(undoTimer);
    undoTimer = null;
  }

  undoAction = null;
}

function showUndo(action) {
  clearUndo();

  undoAction = action;

  undoTimer = setTimeout(() => {
    undoAction = null;
    undoTimer = null;
    render();
  }, 7000);
}

function renderConfirmBar() {
  return `
    <div class="sale-undo sale-confirm" role="alert">
      <span class="sale-undo-text">متأكد من تفريغ الفاتورة كلها؟</span>
      <span class="sale-confirm-actions">
        <button type="button"
          class="sale-undo-btn sale-confirm-danger"
          data-action="clear-confirm"
          aria-label="تفريغ الفاتورة">
          تفريغ
        </button>
        <button type="button"
          class="sale-undo-btn"
          data-action="clear-cancel"
          aria-label="إلغاء">
          إلغاء
        </button>
      </span>
    </div>
  `;
}

function renderUndoBar() {
  if (clearConfirm) return renderConfirmBar();

  if (!undoAction) return '';

  const label = undoAction.kind === 'line'
    ? `اتحذف سطر: ${esc(undoAction.line?.name || '')}`
    : 'اتفّرت الفاتورة';

  return `
    <div class="sale-undo" role="status" aria-live="polite">
      <span class="sale-undo-text">${label}</span>
      <button type="button"
        class="sale-undo-btn"
        data-action="undo"
        aria-label="تراجع">
        تراجع
      </button>
    </div>
  `;
}

function undoLast() {
  if (!undoAction) return;

  const action = undoAction;

  clearUndo();

  if (action.kind === 'line') {
    const index = Math.min(action.index, cart.length);

    cart.splice(index, 0, action.line);
  } else if (action.kind === 'clear') {
    cart = action.cart;
    discountMode = action.discountMode;
    discountValue = action.discountValue;
    paidNow = action.paidNow;
  }

  stockProblems = [];
  message = '';
  messageType = 'error';

  render();
  focusSearch();
}

/* رسالة عامة */

function renderMessage() {
  if (!message) return '';

  const className = messageType === 'success'
    ? 'sale-message-success'
    : messageType === 'warning'
      ? 'sale-message-warning'
      : 'sale-message-error';

  return `
    <div class="sale-message ${className}" role="alert">
      ${esc(message)}
    </div>
  `;
}

/* رأس لوحة الفاتورة */

function renderCartHead() {
  return `
    <header class="n-cart-head">
      <div class="n-cart-heading">
        <h2 class="n-cart-title">فاتورة بيع جديدة</h2>
        <span class="n-draft-badge">مسودة</span>
        <button type="button"
          class="n-cart-clear"
          data-action="clear"
          aria-label="تفريغ الفاتورة"
          title="تفريغ الفاتورة">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M4 7h16"></path>
            <path d="M9 7V5h6v2"></path>
            <path d="M6 7l1 12h10l1-12"></path>
            <path d="M10 11v5M14 11v5"></path>
          </svg>
        </button>
      </div>

      <div class="n-cart-fields">
        <label class="n-cart-customer">
          <span>العميل</span>
          <select data-field="customer"
            aria-label="العميل">
            <option value="">عميل نقدي / اختر عميلًا</option>
            ${customerOptions()}
          </select>
        </label>

        <div class="n-payment-switch" aria-label="طريقة الدفع">
          <button type="button"
            data-action="pay-mode"
            data-mode="cash"
            aria-pressed="${paymentMode === 'cash'}"
            class="${paymentMode === 'cash' ? 'active' : ''}">
            كاش
          </button>

          <button type="button"
            data-action="pay-mode"
            data-mode="card"
            aria-pressed="${paymentMode === 'card'}"
            class="${paymentMode === 'card' ? 'active' : ''}">
            بطاقة
          </button>

        </div>
      </div>

    </header>
  `;
}

/* لوحة الفاتورة كاملة */

function renderCartPanel() {
  return `
    <aside class="n-cart-panel">
      ${renderCartHead()}

      <div class="n-cart-mid">
        ${renderCartList()}
        ${renderMessage()}
        ${problemsHtml(stockProblems)}
        ${renderAdminOverride()}
        ${renderSavedResult()}
      </div>

      <div class="n-cart-bottom">
        ${renderDiscount()}
        ${renderTotals()}
        ${cart.length ? `<div class="n-cart-count" data-role="cart-count">${cartCountText()}</div>` : ''}
        ${renderDeferredPayment(totals())}
      </div>

      <footer class="n-cart-actions">
        <button type="button"
          class="sale-primary"
          data-action="save"
          ${!cart.length || busy || pendingPayload ? 'disabled' : ''}>
          ${busy ? 'جارٍ الحفظ...' : 'حفظ الفاتورة'}
        </button>
      </footer>

      ${renderUndoBar()}
    </aside>
  `;
}

/* شريط تبديل الموبايل */

function renderMobileSwitch() {
  const count = cart.reduce(
    (sum, line) => sum + line.qty * (line.factor || 1),
    0
  );

  const total = totals().total;

  return `
    <nav class="n-switch" aria-label="التنقل بين الأصناف والفاتورة">
      <button type="button"
        data-action="mobile-mode"
        data-mobile-mode="items"
        aria-pressed="${mobileMode === 'items'}"
        class="${mobileMode === 'items' ? 'active' : ''}">
        <span class="n-switch-label">الأصناف والبحث</span>
      </button>

      <button type="button"
        data-action="mobile-mode"
        data-mobile-mode="cart"
        aria-pressed="${mobileMode === 'cart'}"
        class="${mobileMode === 'cart' ? 'active' : ''}">
        <span class="n-switch-label">الفاتورة والدفع</span>
        <span class="n-switch-count${count > 0 ? '' : ' is-zero'}">${fmtQty(count)}</span>
        <span class="n-switch-total">${fmt(total)} ${esc(currency())}</span>
      </button>
    </nav>
  `;
}

/* رسم الشاشة */

function render() {
  if (!root) return;

  const currentRoot = root;
  const token = ++renderToken;

  const gridClass = mobileMode === 'cart'
    ? 'is-cart-mode'
    : 'is-items-mode';

  const itemsContent = mode === 'item'
    ? renderProducts()
    : renderBottleBuilder();

  currentRoot.innerHTML = `
    <section class="sale-page" dir="rtl">
      <div class="n-pos-grid ${gridClass}">
        <section class="n-items-pane">
          ${renderTools()}

          <div data-role="items-content">
            ${itemsContent}
          </div>
        </section>

        ${renderCartPanel()}
      </div>

      ${renderMobileSwitch()}
    </section>
  `;

  updateBottleCost();

  if (lastAddedProductId !== null) {
    const addedId = String(lastAddedProductId);

    requestAnimationFrame(() => {
      if (!root || root !== currentRoot || token !== renderToken) return;

      const card = root.querySelector(
        `[data-product-card="${CSS.escape(addedId)}"]`
      );

      if (card) {
        card.classList.remove('is-added');
        void card.offsetWidth;
        card.classList.add('is-added');
      }

      lastAddedProductId = null;
    });
  }
}

/* تحديث نتائج البحث بدون إعادة رسم الشاشة */

function updateSearchResults(query) {
  if (!root) return;

  const target = root.querySelector('[data-role="items-content"]');
  if (!target) return;

  const q = normalize(query);

  const list = products().filter(p =>
    isReadyProduct(p) &&
    (
      !q ||
      normalize(p.name).includes(q) ||
      normalize(p.category || '').includes(q) ||
      normalize(p.code || '').includes(q) ||
      normalize(p.manufacturer || '').includes(q) ||
      normalize(p.barcode || '').includes(q)
    )
  ).slice(0, 100);

  target.innerHTML = renderProducts(list);
}

/* البحث بالباركود */

function findBarcode(value) {
  const barcode = String(value ?? '').trim();

  if (!barcode) return null;

  return products().find(product =>
    String(product.barcode ?? '').trim() === barcode &&
    isReadyProduct(product)
  ) || null;
}

/* [البند ٣] الصوت: نغمة نجاح قصيرة، ونغمتين نازلين للفشل، ومنع تراكم */

function getAudioCtx() {
  try {
    if (audioCtx) return audioCtx;

    const Ctx = window.AudioContext || window.webkitAudioContext;

    if (!Ctx) return null;

    audioCtx = new Ctx();

    return audioCtx;
  } catch {
    return null;
  }
}

function beep(freq, start, duration, gainValue, waveType) {
  const ctx = getAudioCtx();

  if (!ctx) return;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = waveType || 'sine';
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(gainValue, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

/* ١٢ مسحة ورا بعض = صوت واحد كل 120ms بالكتير، مفيش طابور نغمات بتوصل متأخرة */
function soundSlotFree() {
  const now = performance.now();

  if (now - lastSoundAt < 120) return false;

  lastSoundAt = now;

  return true;
}

function playAddSound() {
  if (!soundSlotFree()) return;

  try {
    const ctx = getAudioCtx();

    if (!ctx) return;

    if (ctx.state === 'suspended') ctx.resume().catch(() => {});

    beep(880, ctx.currentTime, 0.08, 0.09);
  } catch {
    /* الصوت مش حرج */
  }
}

function playErrorSound() {
  if (!soundSlotFree()) return;

  try {
    const ctx = getAudioCtx();

    if (!ctx) return;

    if (ctx.state === 'suspended') ctx.resume().catch(() => {});

    /* [البند ٣] صوت الخطأ: مربّع (أوضح سماعًا من الجيب) وبمكسب أعلى من نغمة النجاح */
    beep(300, ctx.currentTime, 0.09, 0.14, 'square');
    beep(200, ctx.currentTime + 0.11, 0.09, 0.14, 'square');
  } catch {
    /* الصوت مش حرج */
  }
}

/* [البند ٢] المؤشر يرجع لخانة البحث بعد كل إضافة أو قفل نافذة */

function focusSearch() {
  if (!root) return;

  const field = root.querySelector('[data-field="search"]');

  if (field && field.offsetParent !== null) {
    field.focus();
    field.select();
  }
}

function resetScanBuffer() {
  scanBuffer = '';
  scanLastTime = 0;
  scanStartTime = 0;
}

/* متوسط الفاصل بين حروف البافر — المسح الآلي بيكتب أسرع من 35ms للحرف */
function scanIsFast(now) {
  if (scanBuffer.length < 4) return false;
  if (!scanStartTime) return false;

  const span = now - scanStartTime;

  return span / scanBuffer.length <= 35;
}

function scanCharFromCode(code) {
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return code.slice(6);
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);

  return '';
}

/* باركود اتقرأ: الصنف موجود → يتضاف (والدمج بيزوّد الكمية)، مش موجود → رسالة */
function processScan(code) {
  const product = findBarcode(code);

  if (!product) {
    message = 'مفيش صنف بالباركود ده';
    messageType = 'error';
    render();
    focusSearch();
    playErrorSound();
    return;
  }

  stockProblems = [];
  addItem(product, 'base');
}

/* [البند ٢] مستمع المسح العام — capture عشان يسبق Enter بتاع البحث/الباركود
   ويقدر يمنع الحروف إنها تدخل خانة البحث وهي بتتقرأ */
/* Esc على مستوى document: لما التركيز يبقى على body الحدث مش بيعدّي على root */
function handleEscapeKey(event) {
  if (event.key !== 'Escape') return;

  const sheet = document.querySelector('[data-shortcuts-backdrop]:not([hidden])');

  if (sheet) {
    event.stopPropagation();
    closeShortcuts();
    return;
  }

  handleEscape(event);
}

function handleScanKeydown(event) {
  if (!root) return;

  if (event.ctrlKey || event.altKey || event.metaKey) {
    resetScanBuffer();
    return;
  }

  if (document.querySelector('dialog[open], [data-role="modal"]')) {
    resetScanBuffer();
    return;
  }

  const target = event.target;
  const inField = Boolean(
    target && target.closest &&
    target.closest('input, textarea, select, [contenteditable="true"]')
  );
  const field = target?.dataset?.field;
  const scanField = field === 'search' || field === 'barcode';

  /* أي خانة تانية (كمية، سعر، خصم...) — الكتابة فيها مالهاش علاقة بالمسح */
  if (inField && !scanField) {
    resetScanBuffer();
    return;
  }

  const now = performance.now();
  const gap = scanLastTime ? now - scanLastTime : 0;

  if (event.code === 'Enter' || event.code === 'NumpadEnter' || event.code === 'Tab') {
    const code = scanBuffer;
    const fast = scanIsFast(now) || (code.length >= 4 && gap <= 50);

    resetScanBuffer();

    if (fast) {
      event.preventDefault();
      event.stopPropagation();

      if (inField && target) {
        target.value = '';
      }

      processScan(code);
    }

    return;
  }

  const ch = scanCharFromCode(event.code);

  if (!ch) return;

  /* فاصل طويل = مستخدم بيكتب، مش ماسح */
  if (scanBuffer && gap > 60) resetScanBuffer();

  if (!scanBuffer) scanStartTime = now;

  scanBuffer += ch;
  scanLastTime = now;

  /* اتأكدنا إنه مسح → الحروف ما تدخلش خانة البحث */
  if (inField && scanBuffer.length >= 3 && scanIsFast(now)) {
    event.preventDefault();
  }
}

function handleBarcode(value) {
  const product = findBarcode(value);

  if (!product) {
    message = 'لم يتم العثور على صنف بهذا الباركود.';
    messageType = 'error';
    render();
    focusSearch();
    playErrorSound();
    return;
  }

  stockProblems = [];
  addItem(product, 'base');

  const input = root?.querySelector('[data-field="barcode"]');
  if (input) input.value = '';

  focusSearch();
}

/* إعدادات تركيب الزجاجة */

function bottleConfiguration() {
  const oilId = root?.querySelector('[data-field="oil"]')?.value;
  const bottleId = root?.querySelector('[data-field="bottle"]')?.value;

  const oilGrams = numInput(
    root?.querySelector('[data-field="oil-grams"]')?.value
  );

  const alcoholGrams = numInput(
    root?.querySelector('[data-field="alcohol-grams"]')?.value
  );

  const price = numInput(
    root?.querySelector('[data-field="bottle-price"]')?.value
  );

  const oil = productById(oilId);
  const bottle = productById(bottleId);
  const bag = bagProduct();
  const alcohol = alcoholProduct();

  const oilCost = oil ? oilGrams * productCost(oil) : 0;
  const alcoholCost = alcohol
    ? alcoholGrams * productCost(alcohol)
    : 0;

  const bottleCost = bottle ? productCost(bottle) : 0;
  const bagCost = bag ? productCost(bag) : 0;

  return {
    oil,
    bottle,
    bag,
    alcohol,
    oilGrams,
    alcoholGrams,
    price,
    cost: roundMoney(
      oilCost + alcoholCost + bottleCost + bagCost
    )
  };
}

function updateBottleCost() {
  if (!root || mode !== 'bottle') return;

  const config = bottleConfiguration();

  const costTarget = root.querySelector(
    '[data-role="bottle-cost"]'
  );

  if (costTarget) {
    costTarget.textContent = money(config.cost);
  }

  const oilLabel = root.querySelector(
    '[data-role="oil-quantity-label"]'
  );

  if (oilLabel) {
    const unit = String(config.oil?.unit || '').trim();
    oilLabel.textContent = unit ? `${unit} الزيت` : 'الكمية';
  }

  const alcoholLabel = root.querySelector(
    '[data-role="alcohol-quantity-label"]'
  );

  if (alcoholLabel) {
    const unit = String(config.alcohol?.unit || '').trim();
    alcoholLabel.textContent = unit ? `${unit} الكحول` : 'الكمية';
  }
}

function cartBaseFor(productId, skipIndex = -1) {
  return cart.reduce((sum, line, index) => {
    if (index === skipIndex) return sum;

    if (line.type !== 'item') return sum;

    if (String(line.product_id) !== String(productId)) return sum;

    return sum + line.qty * (line.factor || 1);
  }, 0);
}

/* إنشاء سطر صنف */

function makeLine(product, unitKind, qty) {
  const factor = unitKind === 'pack'
    ? Math.max(0, Number(product.pack_factor) || 0)
    : 1;

  return {
    type: 'item',
    product_id: product.id,
    name: productName(product),
    price: unitKind === 'pack'
      ? moneyNumber(product.pack_price)
      : moneyNumber(product.sale_price),
    cost: productCost(product),
    qty,
    unit_kind: unitKind,
    factor,
    unit_label: unitKind === 'pack'
      ? (String(product.pack_unit || '').trim() || 'علبة')
      : (String(product.unit || '').trim() || 'قطعة'),
    size_ml: product.size_ml == null ? null : Number(product.size_ml),
    discount_mode: 'amount',
    discount_value: 0
  };
}

/* إضافة صنف جاهز للسلة */

function addItem(product, unitKind = 'base') {
  if (!product) return;

  const factor = unitKind === 'pack'
    ? Math.max(0, Number(product.pack_factor) || 0)
    : 1;

  if (unitKind === 'pack' && factor <= 0) return;

  const baseLabel = String(product.unit || '').trim() || 'قطعة';
  const packLabel = String(product.pack_unit || '').trim() || 'علبة';
  const allowBreak = Number(product.allow_pack_break) === 1;

  const free = Math.max(
    0,
    (Number(product.stock_qty) || 0) - cartBaseFor(product.id)
  );

  if (free < factor) {
    if (unitKind === 'pack') {
      if (!allowBreak) {
        message = `الرصيد مكفيش ${packLabel} كاملة — متاح ${fmt(free)} ${baseLabel}.`;
        messageType = 'error';
        render();
        focusSearch();
        playErrorSound();
        return;
      }

      // فك الوحدة الكبيرة حسب إعداد الصنف: علب كاملة + الباقي قطع.
      for (let i = cart.length - 1; i >= 0; i -= 1) {
        if (
          cart[i].type === 'item' &&
          String(cart[i].product_id) === String(product.id)
        ) {
          cart.splice(i, 1);
        }
      }

      const packs = Math.floor(free / factor);
      const pieces = Math.floor(free - packs * factor);

      if (packs > 0) {
        cart.push(makeLine(product, 'pack', packs));
      }

      if (pieces > 0) {
        cart.push(makeLine(product, 'base', pieces));
      }

      message = `الرصيد مكفيش ${packLabel} كاملة — اتضافت ${fmt(packs)} ${packLabel}${pieces > 0 ? ` + ${fmt(pieces)} ${baseLabel}` : ''}.`;
      messageType = '';
      lastAddedProductId = product.id;
      render();
      focusSearch();
      playAddSound();
      return;
    }

    if (free < 1) {
      message = `الرصيد مش كفاية من ${productName(product)}.`;
      messageType = 'error';
      render();
      focusSearch();
      playErrorSound();
      return;
    }
  }

  const existing = cart.find(line =>
    line.type === 'item' &&
    String(line.product_id) === String(product.id) &&
    (line.unit_kind || 'base') === unitKind
  );

  if (existing) {
    existing.qty += 1;
  } else {
    cart.push(makeLine(product, unitKind, 1));
  }

  lastAddedProductId = product.id;
  message = '';
  messageType = 'error';
  render();

  /* السطر اللي اتضاف لازم يبان: نزّله في وسط القائمة */
  const added = root?.querySelector(`.cl[data-index="${cart.length - 1}"]`);

  if (added && typeof added.scrollIntoView === 'function') {
    added.scrollIntoView({ block: 'nearest' });
  }

  focusSearch();
  playAddSound();
}

/* إضافة زجاجة تركيب */

function addBottle() {
  const config = bottleConfiguration();

  if (
    !config.oil ||
    !config.bottle ||
    !config.bag ||
    !config.alcohol
  ) {
    message = 'بيانات الزيت أو الزجاجة أو الكيس أو الكحول غير مكتملة.';
    messageType = 'error';
    render();
    return;
  }

  if (config.oilGrams <= 0 || config.price <= 0) {
    message = 'أدخل جرامات زيت وسعر بيع صحيحين.';
    messageType = 'error';
    render();
    return;
  }

  cart.push({
    type: 'bottle',
    name: `تركيب ${productName(config.oil)} - ${productName(config.bottle)}`,
    oils: [{
      product_id: config.oil.id,
      grams: config.oilGrams
    }],
    alcohol_g: config.alcoholGrams,
    alcohol_id: config.alcohol.id,
    bottle_id: config.bottle.id,
    bag_qty: 1,
    bag_id: config.bag.id,
    price: config.price,
    cost: config.cost,
    qty: 1,
    bottle_size_ml: config.bottle.size_ml == null
      ? null
      : Number(config.bottle.size_ml),
    discount_mode: 'amount',
    discount_value: 0
  });

  message = '';
  messageType = 'error';
  render();
}

/* بناء بيانات الفاتورة: نفس شكل JSON الحالي */

function buildPayload() {
  const t = totals();

  const items = cart.map(line => {
    const discount = {
      mode: line.discount_mode === 'percent' ? 'percent' : 'amount',
      value: Number(line.discount_value) || 0
    };

    if (line.type === 'item') {
      return {
        type: 'item',
        product_id: line.product_id,
        price: line.price,
        qty: line.qty,
        unit: line.unit_kind || 'base',
        discount
      };
    }

    return {
      type: 'bottle',
      oils: line.oils.map(oil => ({
        product_id: oil.product_id,
        grams: oil.grams
      })),
      alcohol_g: line.alcohol_g,
      alcohol_id: line.alcohol_id,
      bottle_id: line.bottle_id,
      bag_qty: line.bag_qty,
      bag_id: line.bag_id,
      price: line.price,
      qty: line.qty,
      discount
    };
  });

  const payload = {
    items,
    discount: roundMoney(t.discount),
    payment_method: paymentMode === 'card' ? 'card' : 'cash'
  };

  if (customerId) {
    payload.customer_id = Number(customerId);
  }

  payload.paid = paidValue(t.grandTotal);

  return payload;
}

/* فحص المخزون قبل الحفظ */

function checkCartStock(cart, products) {
  const problems = [];
  const stockMap = new Map(products.map(p => [String(p.id), p]));

  function check(productId, wanted, unit) {
    const product = stockMap.get(String(productId));
    if (!product) return;

    const available = Number(product.stock_qty) || 0;
    const required = Number(wanted) || 0;

    if (required > available) {
      problems.push({
        name: product.name,
        wanted: required,
        available,
        unit
      });
    }
  }

  for (const line of cart) {
    if (line.type === 'item') {
      check(
        line.product_id,
        line.qty * (line.factor || 1),
        line.unit_kind === 'pack'
          ? (line.unit_label || 'قطعة')
          : 'قطعة'
      );
    }

    if (line.type === 'bottle') {
      for (const oil of line.oils || []) {
        check(oil.product_id, oil.grams, 'جرام');
      }

      check(line.bottle_id, line.qty, 'قطعة');
      check(line.bag_id, line.bag_qty, 'قطعة');
    }
  }

  return problems;
}

/* تفريغ الفاتورة */

function clearSale() {
  if (busy) return;

  cart = [];
  discountMode = 'amount';
  discountValue = 0;
  paidNow = '';
  pendingPayload = null;
  adminPassword = '';
  stockProblems = [];
  lastResult = null;
  message = '';
  messageType = 'error';

  clearUndo();
  clearConfirm = false;
  render();
}

/* تحديث حالة شريط الموبايل */

function setMobileMode(nextMode) {
  mobileMode = nextMode === 'cart' ? 'cart' : 'items';

  const grid = root?.querySelector('.n-pos-grid');

  if (grid) {
    grid.classList.toggle('is-items-mode', mobileMode === 'items');
    grid.classList.toggle('is-cart-mode', mobileMode === 'cart');
  }

  root?.querySelectorAll('[data-action="mobile-mode"]').forEach(button => {
    const active = button.dataset.mobileMode === mobileMode;

    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

/* حفظ الفاتورة والتجاوز */

async function submitSale(override = false) {
  if (busy || (!pendingPayload && !cart.length)) return;

  const payload = override ? pendingPayload : buildPayload();

  if (override && !adminPassword.trim()) {
    message = 'أدخل كلمة مرور الأدمن.';
    messageType = 'error';
    render();
    return;
  }

  const liveTotal = totals();

  if (paidValue(liveTotal.total) < liveTotal.total && !String(customerId || '').trim()) {
    message = 'اختر العميل — الباقي هيتسجل عليه مديونية.';
    messageType = 'error';
    render();
    return;
  }

  if (!override) {
    const problems = checkCartStock(cart, products());

    if (problems.length) {
      pendingPayload = payload;
      stockProblems = problems;
      adminPassword = '';
      message = '';
      messageType = 'error';
      mobileMode = 'cart';
      render();

      root?.querySelector('[data-field="admin-password"]')?.focus();
      return;
    }
  }

  stockProblems = [];
  busy = true;
  message = '';
  render();

  try {
    const body = override
      ? {
          ...payload,
          override: true,
          admin_password: adminPassword
        }
      : payload;

    /* مفتاح منع التكرار: بيتولد مرة لكل فاتورة ويفضل ثابت لو الإرسال
       أعاد المحاولة (شبكة قطعت). لو رجع بنجاح بيتجدد للفاتورة اللي بعدها. */
    if (!saleRequestKey) {
      saleRequestKey = `sale-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }

    const response = await fetch('/api/sales', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': saleRequestKey
      },
      body: JSON.stringify(body)
    });

    let result = {};

    try {
      result = await response.json();
    } catch {
      result = {};
    }

    if (
      response.status === 409 &&
      result.error === 'insufficient_stock' &&
      !override
    ) {
      pendingPayload = payload;
      adminPassword = '';
      busy = false;

      stockProblems = Array.isArray(result.problems)
        ? result.problems
        : [];

      message = stockProblems.length
        ? ''
        : 'المخزون غير كافٍ. يمكن طلب تجاوز بصلاحية الأدمن.';

      messageType = 'error';
      mobileMode = 'cart';
      render();

      root?.querySelector('[data-field="admin-password"]')?.focus();
      return;
    }

    if (!response.ok) {
      if (
        response.status === 403 &&
        (result.error === 'forbidden_price' || result.error === 'forbidden_discount')
      ) {
        message = result.error === 'forbidden_price'
          ? 'تغيير سعر الصنف متاح للمدير فقط'
          : 'خصم الصنف متاح للمدير فقط';
        messageType = 'error';
        busy = false;
        render();
        return;
      }

      throw new Error(
        result.message || result.error || `HTTP ${response.status}`
      );
    }

    lastResult = {
      total: result.sale?.total ?? result.grandTotal,
      grandTotal: result.sale
        ? (Number(result.sale.total) || 0) + (Number(result.sale.tax_amount) || 0)
        : result.grandTotal,
      cost: result.sale?.cost ?? result.cost,
      profit: result.sale?.profit ?? result.profit,
      paid: result.sale?.paid,
      remaining: result.sale?.remaining,
      warnings: result.warnings
    };

    /* الفاتورة نجحت — مفتاح منع التكرار بيتجدد للفاتورة اللي بعدها */
    saleRequestKey = '';

    cart = [];
    pendingPayload = null;
    adminPassword = '';
    discountValue = 0;
    discountMode = 'amount';
    stockProblems = [];
    paymentMode = 'cash';
    customerId = '';
    paidNow = '';

    message = '';
    busy = false;
    mobileMode = 'cart';

    await reloadState();
    clearUndo();
    clearConfirm = false;
    render();

    /* بعد الحفظ المؤشر بيرجع على خانة الباركود عشان الكاشير يكمّل مسح */
    const focusBarcode = () => {
      const barcodeField = root?.querySelector('[data-field="barcode"]');

      if (barcodeField && !barcodeField.disabled) {
        barcodeField.focus({ preventScroll: true });
      }
    };

    requestAnimationFrame(focusBarcode);

  } catch (error) {
    busy = false;
    message = `تعذر حفظ الفاتورة: ${error.message}`;
    messageType = 'error';
    render();
  }
}

/* إعادة تحميل بيانات النظام */

async function reloadState() {
  const response = await fetch('/api/state', {
    headers: {
      Accept: 'application/json'
    }
  });

  if (!response.ok) {
    throw new Error(`تعذر تحديث البيانات: HTTP ${response.status}`);
  }

  const fresh = await response.json();
  data = fresh;
}

/* أحداث النقر */

async function handleClick(event) {
  const button = event.target.closest('[data-action]');

  if (!button || !root?.contains(button)) return;

  const action = button.dataset.action;
  const index = Number(button.dataset.index);

  if (action === 'pay-mode') {
    const selectedMode = button.dataset.mode;

    paymentMode = ['cash', 'card'].includes(selectedMode)
      ? selectedMode
      : 'cash';

    message = '';
    render();
    return;
  }

  if (action === 'mode') {
    mode = button.dataset.mode === 'bottle'
      ? 'bottle'
      : 'item';

    message = '';
    stockProblems = [];
    render();
    return;
  }

  if (action === 'mobile-mode') {
    setMobileMode(button.dataset.mobileMode);
    return;
  }

  if (action === 'add-item') {
    stockProblems = [];

    const product = productById(button.dataset.productId);

    addItem(
      product,
      button.dataset.unit === 'pack' ? 'pack' : 'base'
    );

    return;
  }

  if (action === 'save-blend') {
    if (!hasPermission('blends.manage')) return;

    if (!customerId) {
      message = 'اختر العميل أولاً لحفظ التركيبة.';
      messageType = 'error';
      render();
      return;
    }

    const name = root?.querySelector('[data-field="blend-name"]')?.value.trim();
    const config = bottleConfiguration();

    if (!name) {
      message = 'اكتب اسم التركيبة.';
      messageType = 'error';
      render();
      return;
    }

    if (!config.oil || !config.bottle) {
      message = 'اختر الزيت والزجاجة أولاً.';
      messageType = 'error';
      render();
      return;
    }

    try {
      const response = await fetch('/api/blends', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_id: Number(customerId),
          name,
          bottle_id: config.bottle.id,
          oils: [{
            product_id: config.oil.id,
            grams: config.oilGrams
          }],
          alcohol_id: config.alcohol?.id ?? null,
          alcohol_g: config.alcoholGrams,
          bag_id: config.bag?.id ?? null,
          bag_qty: 1,
          sale_price: config.price
        })
      });

      const result = await response.json();

      if (!response.ok) {
        message = result.error === 'forbidden'
          ? 'مش مسموح لك بحفظ التركيبات.'
          : 'تعذر حفظ التركيبة.';
        messageType = 'error';
        render();
        return;
      }

      savedBlends = [result.blend, ...savedBlends];
      message = 'تم حفظ التركيبة للعميل.';
      messageType = 'success';
      render();
    } catch {
      message = 'تعذر الاتصال لحفظ التركيبة.';
      messageType = 'error';
      render();
    }

    return;
  }

  if (action === 'load-blend') {
    const blend = savedBlends.find(
      item => Number(item.id) === Number(button.dataset.blendId)
    );

    if (!blend) return;

    const oils = Array.isArray(blend.oils) ? blend.oils : [];

    if (oils.length > 1) {
      message = 'التركيبة تحتوي على أكثر من زيت، ومش هتتحمّل لأن شاشة التركيب تدعم زيت واحد فقط.';
      messageType = 'error';
      render();
      return;
    }

    const oil = oils[0];

    root.querySelector('[data-field="blend-name"]').value = blend.name || '';

    root.querySelector('[data-field="oil"]').value =
      oil ? String(oil.product_id) : '';

    root.querySelector('[data-field="oil-grams"]').value =
      toLatinDigits(String(oil?.grams ?? 0));

    root.querySelector('[data-field="bottle"]').value =
      blend.bottle_id == null ? '' : String(blend.bottle_id);

    root.querySelector('[data-field="alcohol-grams"]').value =
      toLatinDigits(String(blend.alcohol_g ?? 0));

    root.querySelector('[data-field="bottle-price"]').value =
      toLatinDigits(String(blend.sale_price ?? 0));

    message = 'تم تحميل التركيبة.';
    messageType = 'success';
    updateBottleCost();
    return;
  }

  if (action === 'delete-blend') {
    if (!hasPermission('blends.manage')) return;

    const id = Number(button.dataset.blendId);

    try {
      const response = await fetch(`/api/blends/${id}`, {
        method: 'DELETE'
      });

      const result = await response.json();

      if (!response.ok) {
        message = result.error === 'forbidden'
          ? 'مش مسموح لك بمسح التركيبات.'
          : 'تعذر مسح التركيبة.';
        messageType = 'error';
        render();
        return;
      }

      savedBlends = savedBlends.filter(
        blend => Number(blend.id) !== id
      );

      message = 'تم مسح التركيبة.';
      messageType = 'success';
      render();
    } catch {
      message = 'تعذر الاتصال لمسح التركيبة.';
      messageType = 'error';
      render();
    }

    return;
  }

  if (action === 'add-bottle') {
    stockProblems = [];
    addBottle();
    return;
  }

  if (action === 'qty-up' && cart[index]) {
    stockProblems = [];
    cart[index].qty += 1;
    render();
    return;
  }

  if (action === 'qty-down' && cart[index]) {
    stockProblems = [];
    cart[index].qty = Math.max(1, cart[index].qty - 1);
    render();
    return;
  }

  if (action === 'remove' && cart[index]) {
    const removed = cart[index];

    stockProblems = [];
    cart.splice(index, 1);

    showUndo({ kind: 'line', line: { ...removed }, index });
    render();
    return;
  }

  if (action === 'exact-payment') {
    paidNow = String(totals().total);
    render();
    root?.querySelector('[data-field="paid-now"]')?.focus();
    return;
  }

  if (action === 'quick-payment') {
    paidNow = String(
      Math.min(totals().total, numInput(button.dataset.value))
    );

    render();
    return;
  }

  if (action === 'save') {
    submitSale(false);
    return;
  }

  if (action === 'clear') {
    if (busy) return;

    /* [البند ٤] تفريغ الفاتورة كلها بسؤال أول — «متأكد؟» جوه البانل، مش dialog */
    if (!cart.length) return;

    clearUndo();
    clearConfirm = true;
    message = '';
    messageType = 'error';
    render();
    return;
  }

  if (action === 'clear-confirm') {
    if (busy) return;

    clearConfirm = false;

    if (cart.length > 0) {
      showUndo({
        kind: 'clear',
        cart: cart.map(line => ({ ...line })),
        discountMode,
        discountValue,
        paidNow
      });
    }

    cart = [];
    discountMode = 'amount';
    discountValue = 0;
    paidNow = '';
    pendingPayload = null;
    adminPassword = '';
    stockProblems = [];
    lastResult = null;
    message = '';
    messageType = 'error';

    render();
    return;
  }

  if (action === 'clear-cancel') {
    clearConfirm = false;
    render();
    return;
  }

  if (action === 'undo') {
    undoLast();
    return;
  }

  if (action === 'override') {
    submitSale(true);
    return;
  }

  if (action === 'cancel-override') {
    pendingPayload = null;
    adminPassword = '';
    message = '';
    stockProblems = [];
    render();
    return;
  }

  if (action === 'new-sale') {
    lastResult = null;
    message = '';
    stockProblems = [];
    mobileMode = 'items';
    render();
  }
}

/* تحديث المجاميع أثناء الكتابة */

function syncDiscountRows(t) {
  const totalsEl = root.querySelector('.totals');
  if (!totalsEl) return;
  const hasDiscount = Number(t.discount) > 0;
  let beforeRow = totalsEl.querySelector('.t-row [data-total="before"]')?.closest('.t-row');
  let discountRow = totalsEl.querySelector('.t-row.is-discount [data-total="discount"]')?.closest('.t-row');
  if (hasDiscount) {
    if (!beforeRow) {
      beforeRow = document.createElement('div');
      beforeRow.className = 't-row';
      beforeRow.innerHTML = '<span>\u0642\u0628\u0644 \u0627\u0644\u062e\u0635\u0645</span><span class="v" data-total="before"></span>';
    }
    if (!discountRow) {
      discountRow = document.createElement('div');
      discountRow.className = 't-row is-discount';
      discountRow.innerHTML = '<span>\u0627\u0644\u062e\u0635\u0645</span><span class="v" data-total="discount"></span>';
    }
    const firstRow = totalsEl.querySelector('.t-row');
    if (!beforeRow.isConnected) totalsEl.insertBefore(beforeRow, firstRow);
    if (!discountRow.isConnected) totalsEl.insertBefore(discountRow, firstRow);
    beforeRow.querySelector('[data-total="before"]').innerHTML = `<bdi class="num" dir="ltr">${money(t.before)}</bdi>`;
    discountRow.querySelector('[data-total="discount"]').innerHTML = `<bdi class="num" dir="ltr">\u2212${money(t.discount)}</bdi>`;
  } else {
    beforeRow?.remove();
    discountRow?.remove();
  }

}

function refreshLiveSummary() {
  if (!root) return;

  const t = totals();

  syncDiscountRows(t);

  const values = {
    before: t.before,
    discount: t.discount,
    cost: t.cost,
    profit: t.profit,
    net: t.grandTotal,
    tax: t.taxAmount,
    total: t.grandTotal
  };

  Object.entries(values).forEach(([key, value]) => {
    const element = root.querySelector(`[data-total="${key}"]`);

    if (element) {
      if (key === 'discount') {
        element.innerHTML = `<bdi class="num" dir="ltr">\u2212${money(value)}</bdi>`;
      } else if (key === 'before') {
        element.innerHTML = `<bdi class="num" dir="ltr">${money(value)}</bdi>`;
      } else {
        element.textContent = money(value);
      }
    }
  });

  paintRemaining(t.grandTotal, paidValue(t.grandTotal));

  const switchTotal = root.querySelector('.n-switch-total');

  if (switchTotal) {
    switchTotal.textContent = `${fmt(t.grandTotal)} ${currency()}`;
  }

  const line = root.querySelector('.n-grand strong');

  if (line) {
    line.textContent = money(t.grandTotal);
  }

  /* صف «الحالة» بيتحدّث مع أي تغيير في الخصم أو الأصناف */
  refreshStatusPill(t);
  refreshCustomerDebtRow(t, paidValue(t.grandTotal));

  // إجمالي كل سطر بيتحدّث مع تعديل السعر أو خصم السطر، من غير ما نعيد رسم السطور (عشان الفوكس مايضيعش)
  root.querySelectorAll('.n-cart-line').forEach((element, index) => {
    const line = cart[index];

    if (!line) return;

    const gross = roundMoney(line.price * line.qty);

    const lineDiscount = roundMoney(Math.min(
      gross,
      line.discount_mode === 'percent'
        ? gross * Math.min(100, Math.max(0, Number(line.discount_value) || 0)) / 100
        : Math.max(0, Number(line.discount_value) || 0)
    ));

    const target = element.querySelector('.n-cart-line-total');

    if (target) {
      target.textContent = money(roundMoney(Math.max(0, gross - lineDiscount)));
    }
  });

  const saveButton = root.querySelector('[data-action="save"]');

  if (saveButton) {
    saveButton.disabled = !cart.length || busy || Boolean(pendingPayload);
  }
}

/* أحداث الإدخال */

function handleInput(event) {
  const field = event.target.dataset.field;

  if (!field) return;

  if (field === 'search') {
    updateSearchResults(event.target.value);
    return;
  }

  if (field === 'discount-value') {
    discountValue = numInput(event.target.value);
    refreshLiveSummary();
    return;
  }

  if (['cart-qty', 'cart-price', 'cart-discount-value'].includes(field)) {
    const index = Number(event.target.dataset.index);
    const line = cart[index];

    if (!line) return;

    if (field === 'cart-qty') {
      line.qty = Math.max(1, Math.floor(numInput(event.target.value, 1)));
    }

    if (field === 'cart-price') {
      line.price = Math.max(0, numInput(event.target.value));
    }

    if (field === 'cart-discount-value') {
      line.discount_value = Math.max(0, numInput(event.target.value));
    }

    refreshLiveSummary();
    return;
  }

  if (field === 'admin-password') {
    adminPassword = event.target.value;
    return;
  }

  if (field === 'paid-now') {
    paidNow = event.target.value;

    const t = totals();
    const paid = paidValue(t.grandTotal);

    /* الخانة بتسيب اللي الكاشير كتبه زي ما هو — بيتقص في الحساب بس
       (السيرفر بيرفض paid > total). المرتجع بيتحسب من الرقم المكتوب. */

    const paidEl = root.querySelector('[data-total="paid"]');

    if (paidEl) {
      paidEl.textContent = money(paid);
    }

    paintRemaining(t.grandTotal, paid);

    refreshCustomerDebtRow(t, paid);
    refreshStatusPill(t, paid);

    return;
  }

  if (
    ['oil-grams', 'alcohol-grams', 'bottle-price'].includes(field)
  ) {
    updateBottleCost();
  }
}

/* أحداث تغيير الحقول */

async function handleChange(event) {
  const field = event.target.dataset.field;

  if (!field) return;

  if (field === 'customer') {
    customerId = event.target.value;
    savedBlends = [];

    if (!customerId) {
      render();
      return;
    }

    try {
      const response = await fetch(
        `/api/customers/${encodeURIComponent(customerId)}/blends`
      );

      const result = await response.json();

      if (!response.ok) {
        message = 'تعذر تحميل تركيبات العميل.';
      } else {
        savedBlends = Array.isArray(result.blends)
          ? result.blends
          : [];
        message = '';
      }
    } catch {
      savedBlends = [];
      message = 'تعذر الاتصال لتحميل تركيبات العميل.';
    }

    render();
    return;
  }

  if (field === 'cart-discount-mode') {
    const index = Number(event.target.dataset.index);
    const line = cart[index];

    if (line) {
      line.discount_mode = event.target.value === 'percent'
        ? 'percent'
        : 'amount';

      refreshLiveSummary();
    }

    return;
  }

  if (field === 'discount-mode') {
    discountMode = event.target.value;
    refreshLiveSummary();
    return;
  }

  if (field === 'discount-value') {
    discountValue = numInput(event.target.value);
    refreshLiveSummary();
    return;
  }

  if (field === 'cart-qty') {
    const index = Number(event.target.dataset.index);

    if (cart[index]) {
      stockProblems = [];

      cart[index].qty = Math.max(
        1,
        Math.floor(numInput(event.target.value, 1))
      );

      render();
    }

    return;
  }

  if (['oil', 'bottle'].includes(field)) {
    stockProblems = [];

    const config = bottleConfiguration();

    if (field === 'bottle') {
      const priceInput = root.querySelector(
        '[data-field="bottle-price"]'
      );

      if (priceInput && config.bottle) {
        priceInput.value = toLatinDigits(
          String(moneyNumber(config.bottle.sale_price))
        );
      }
    }

    updateBottleCost();
  }
}

/* اختصارات لوحة المفاتيح */

/* [البند ٨] Esc بيرجع خطوة واحدة: قائمة السطر → تأكيد التفريغ → كارت الأدمن → وضع الفاتورة */

function handleEscape(event) {
  if (!root) return;

  const openDetails = root.querySelector('.cl-more[open]');

  if (openDetails) {
    event.preventDefault();
    openDetails.removeAttribute('open');
    return;
  }

  if (clearConfirm) {
    event.preventDefault();
    clearConfirm = false;
    render();
    focusSearch();
    return;
  }

  if (pendingPayload) {
    event.preventDefault();
    pendingPayload = null;
    adminPassword = '';
    render();
    focusSearch();
    return;
  }

  if (mobileMode === 'cart') {
    event.preventDefault();
    setMobileMode('items');
    focusSearch();
  }
}

function shortcutsSheetHtml() {
  return `
    <div class="n-shortcuts-backdrop" data-shortcuts-backdrop hidden>
      <section class="n-shortcuts-sheet" data-shortcuts role="dialog" aria-modal="true"
        aria-labelledby="shortcutsTitle" tabindex="-1">
        <h2 id="shortcutsTitle">اختصارات الكيبورد</h2>
        <ul>
          <li><kbd>F1</kbd><span>مساعدة</span></li>
          <li><kbd>F2</kbd><span>حفظ</span></li>
          <li><kbd>F3</kbd><span>تفريغ</span></li>
          <li><kbd>F4</kbd><span>باركود</span></li>
          <li><kbd>F5</kbd><span>بحث</span></li>
          <li><kbd>F6</kbd><span>تبديل نوع البيع</span></li>
        </ul>
        <button type="button" class="n-shortcuts-close" data-shortcuts-close>إغلاق</button>
      </section>
    </div>
  `;
}

function openShortcuts() {
  if (!root) return;

  let backdrop = root.querySelector('[data-shortcuts-backdrop]');

  if (!backdrop) {
    root.insertAdjacentHTML('beforeend', shortcutsSheetHtml());
    backdrop = root.querySelector('[data-shortcuts-backdrop]');
  }

  if (!backdrop) return;

  backdrop.hidden = false;

  const sheet = backdrop.querySelector('[data-shortcuts]');
  const closeButton = sheet?.querySelector('[data-shortcuts-close]');

  if (closeButton) closeButton.focus();
  else sheet?.focus();
}

function closeShortcuts() {
  const backdrop = root.querySelector('[data-shortcuts-backdrop]');
  if (!backdrop) return;

  backdrop.hidden = true;

  const search = root.querySelector('[data-field="search"]');
  if (search) search.focus();
}

document.addEventListener('click', event => {
  if (!root || !root.isConnected) return;

  if (event.target.closest('[data-shortcuts-close]')) {
    closeShortcuts();
    return;
  }

  if (event.target.matches('[data-shortcuts-backdrop]')) {
    closeShortcuts();
  }
});

function handleKeydown(event) {
  if (!root || !root.isConnected) return;

  const target = event.target;
  const field = target?.dataset?.field;

  const isTyping = target.matches(
    'input, textarea, select, [contenteditable="true"]'
  );

  if (
    event.key === 'Enter' &&
    field === 'search'
  ) {
    event.preventDefault();

    const first = root.querySelector(
      '[data-role="items-content"] [data-action="add-item"]'
    );

    first?.click();
    return;
  }

  if (
    event.key === 'Enter' &&
    field === 'barcode'
  ) {
    event.preventDefault();
    handleBarcode(target.value);
    return;
  }

  if (event.key === 'F1') {
    event.preventDefault();

    const backdrop = root.querySelector('[data-shortcuts-backdrop]');

    if (backdrop && !backdrop.hidden) closeShortcuts();
    else openShortcuts();

    return;
  }

  if (event.key === 'F6') {
    event.preventDefault();

    const other = root.querySelector('[data-action="mode"]:not(.active)');
    other?.click();

    return;
  }

  if (event.key === 'F2') {
    event.preventDefault();

    if (!busy && cart.length && !pendingPayload) {
      submitSale(false);
    }

    return;
  }

  if (event.key === 'F3') {
    event.preventDefault();

    if (busy || !cart.length) return;

    clearUndo();
    clearConfirm = true;
    render();
    return;
  }

  if (event.key === 'F4') {
    event.preventDefault();

    const barcode = root.querySelector('[data-field="barcode"]');

    if (barcode) {
      barcode.focus();
      barcode.select();
    }

    return;
  }

  if (event.key === 'F5') {
    event.preventDefault();

    const search = root.querySelector('[data-field="search"]');

    if (search) {
      setMobileMode('items');
      search.focus();
      search.select();
    }

    return;
  }

  if (
    event.key === '/' &&
    !isTyping &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey
  ) {
    event.preventDefault();

    const search = root.querySelector('[data-field="search"]');

    if (search) {
      setMobileMode('items');
      search.focus();
    }
  }
}

/* تحميل الشاشة */

export async function mount(container, state) {
  unmount();

  root = container;
  mountedContainer = container;

  data = null;
  cart = [];
  mode = 'item';
  discountMode = 'amount';
  discountValue = 0;
  adminPassword = '';
  pendingPayload = null;
  busy = false;
  lastResult = null;
  message = '';
  messageType = 'error';
  stockProblems = [];
  paymentMode = 'cash';
  customerId = '';
  paidNow = '';

  mobileMode = 'items';
  lastAddedProductId = null;

  root.addEventListener('click', handleClick);
  root.addEventListener('input', handleInput);
  root.addEventListener('change', handleChange);
  document.addEventListener('keydown', handleKeydown);
  document.addEventListener('keydown', handleScanKeydown, true);
  document.addEventListener('keydown', handleEscapeKey, true);

  render();

  try {
    const response = await fetch('/api/state', {
      headers: {
        Accept: 'application/json'
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const result = await response.json();

    if (!result || !Array.isArray(result.products)) {
      throw new Error('استجابة بيانات المنتجات غير صالحة.');
    }

    // منع تحديث الصفحة لو تم إلغاء mount أثناء التحميل.
    if (!root || root !== container || mountedContainer !== container) {
      return;
    }

    data = result;
    message = '';

    /* جاي من كشف العميل: «+ فاتورة جديدة» بتفتح البيع والعميل محدد */
    let presetCustomer = '';

    try {
      presetCustomer = sessionStorage.getItem('misk_sale_customer') || '';
      sessionStorage.removeItem('misk_sale_customer');
    } catch {
      presetCustomer = '';
    }

    if (presetCustomer && customers().some(
      customer => String(customer.id) === String(presetCustomer)
    )) {
      customerId = String(presetCustomer);
      savedBlends = [];

      try {
        const blendsResponse = await fetch(
          `/api/customers/${encodeURIComponent(customerId)}/blends`
        );

        const blendsBody = await blendsResponse.json();

        if (blendsResponse.ok && Array.isArray(blendsBody.blends)) {
          savedBlends = blendsBody.blends;
        }
      } catch {
        savedBlends = [];
      }
    }

    render();

  } catch (error) {
    if (!root || root !== container || mountedContainer !== container) {
      return;
    }

    data = null;

    root.innerHTML = `
      <section class="sale-page" dir="rtl">
        <div class="sale-message sale-message-error" role="alert">
          <strong>تعذّر تحميل بيانات البيع.</strong>
          <span>تحقق من الاتصال وحاول مرة أخرى.</span>
          <span>${esc(error.message)}</span>
        </div>

        <button type="button"
          class="sale-primary"
          data-action="reload">
          إعادة المحاولة
        </button>
      </section>
    `;

    root.insertAdjacentHTML('beforeend', shortcutsSheetHtml());
  }
}

/* إزالة الشاشة والمستمعات */

export function unmount() {
  if (root) {
    root.removeEventListener('click', handleClick);
    root.removeEventListener('input', handleInput);
    root.removeEventListener('change', handleChange);
    document.removeEventListener('keydown', handleKeydown);
    root.innerHTML = '';
  }

  document.removeEventListener('keydown', handleScanKeydown, true);
  document.removeEventListener('keydown', handleEscapeKey, true);
  resetScanBuffer();
  clearUndo();
  clearConfirm = false;

  root = null;
  mountedContainer = null;
  data = null;
  cart = [];
  pendingPayload = null;
  lastResult = null;
  busy = false;
  lastAddedProductId = null;
  renderToken += 1;
}
