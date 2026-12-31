// public/pages/sale.js

import { parseNum, toArabicDigits } from '/js/number-input.js';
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

let mobileMode = 'items';
let lastAddedProductId = null;
let renderToken = 0;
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

function paidValue(total) {
  if (paymentMode !== 'credit') return roundMoney(total);

  const raw = String(paidNow ?? '').trim();
  if (!raw) return 0;

  return roundMoney(Math.min(total, Math.max(0, numInput(raw))));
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

  return {
    before,
    discount,
    total,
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
      ${esc(customer.name)}${moneyNumber(customer.balance) > 0
        ? ` — عليه ${fmt(customer.balance)}`
        : ''}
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

  return `
    <article class="n-pcard ${added ? 'is-added' : ''}"
      data-product-card="${esc(product.id)}">

      <button type="button"
        class="n-pcard-main"
        data-action="add-item"
        data-product-id="${esc(product.id)}"
        data-unit="base"
        aria-label="إضافة ${esc(productName(product))} للسلة"
        style="all:unset;display:flex;flex-direction:column;flex:1;min-width:0;cursor:pointer">

        ${product.image_key && product.rev
          ? `<span class="n-pcard-thumb"><img src="/img/${encodeURIComponent(product.id)}?v=${encodeURIComponent(product.rev)}" alt="" loading="lazy" width="72" height="72"></span>`
          : '<span class="n-pcard-thumb"><img src="/icons/product-placeholder.png" alt="" width="72" height="72"></span>'}

        <strong class="n-pcard-name">
          ${esc(productName(product))}
        </strong>

        ${Number(product.size_ml) > 0 ? `
          <span class="n-pcard-meta">
            الحجم: ${fmt(product.size_ml)} مل
          </span>
        ` : ''}

        ${String(product.manufacturer || '').trim() ? `
          <span class="n-pcard-meta">
            الشركة المصنعة: ${esc(product.manufacturer)}
          </span>
        ` : ''}

        ${String(product.category || '').trim() ? `
          <span class="n-pcard-meta">
            الماركة/التصنيف: ${esc(product.category)}
          </span>
        ` : ''}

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
            value="١٠">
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
            value="٠">
        </label>

        <label class="sale-field">
          <span>سعر البيع</span>
          <input type="text"
            inputmode="decimal"
            dir="ltr"
            data-field="bottle-price"
            value="٠">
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

  return `
    <article class="n-cart-line">
      <div class="n-cart-line-head">
        <strong class="n-cart-line-name">
          ${esc(line.name)}
          ${line.type === 'bottle'
            ? '<span class="n-chip">تركيب</span>'
            : ''}
        </strong>

        <button type="button"
          class="n-cart-remove"
          data-action="remove"
          data-index="${index}"
          aria-label="حذف ${esc(line.name)}">
          ×
        </button>
      </div>

      <div class="n-cart-line-meta">
        ${size != null && Number(size) > 0
          ? `<span>الحجم: ${fmtQty(size)} مل</span>`
          : ''}
        ${line.unit_label ? `<span>${esc(line.unit_label)}</span>` : ''}
      </div>

      <div class="n-cart-line-bottom">
        <div class="n-qty">
          <button type="button"
            data-action="qty-down"
            data-index="${index}"
            aria-label="تقليل الكمية">−</button>

          <input type="text"
            inputmode="decimal"
            dir="ltr"
            data-field="cart-qty"
            data-index="${index}"
            value="${fmtQty(line.qty)}"
            aria-label="كمية ${esc(line.name)}">

          <button type="button"
            data-action="qty-up"
            data-index="${index}"
            aria-label="زيادة الكمية">+</button>
        </div>

        <strong class="n-cart-line-total">
          ${money(lineTotal)}
        </strong>
      </div>

      <div class="n-cart-line-meta">
        <label>
          السعر
          <input type="text"
            inputmode="decimal"
            dir="ltr"
            data-field="cart-price"
            data-index="${index}"
            value="${esc(String(line.price))}"
            aria-label="سعر ${esc(line.name)}">
        </label>
      </div>

      <section class="sale-discount-block">
        <div class="sale-discount-heading">
          <strong>خصم الصنف</strong>
        </div>

        <div class="sale-discount-controls">
          <select data-field="cart-discount-mode"
            data-index="${index}"
            class="sale-select"
            aria-label="نوع خصم ${esc(line.name)}">
            <option value="amount"
              ${(line.discount_mode || 'amount') === 'amount' ? 'selected' : ''}>
              مبلغ
            </option>
            <option value="percent"
              ${line.discount_mode === 'percent' ? 'selected' : ''}>
              نسبة مئوية
            </option>
          </select>

          <input type="text"
            data-field="cart-discount-value"
            data-index="${index}"
            inputmode="decimal"
            dir="ltr"
            class="sale-input"
            value="${esc(toArabicDigits(String(line.discount_value || 0)))}"
            aria-label="قيمة خصم ${esc(line.name)}">
        </div>
      </section>
    </article>
  `;
}

/* قائمة سطور الفاتورة */

function renderCartList() {
  if (!cart.length) {
    return `
      <div class="n-empty">
        <img src="/icons/cart.webp" alt="" width="24" height="24">
        <h3 class="n-empty-title">الفاتورة فارغة</h3>
        <p class="n-empty-description">
          اختر صنفًا من اللوحة المقابلة لإضافته للفاتورة.
        </p>
      </div>
    `;
  }

  return `
    <div class="n-cart-list">
      ${cart.map(renderCartLine).join('')}
    </div>
  `;
}

/* خصم الفاتورة */

function renderDiscount() {
  return `
    <section class="sale-discount-block">
      <div class="sale-discount-heading">
        <strong>خصم الفاتورة</strong>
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

        <input type="text"
          data-field="discount-value"
          inputmode="decimal"
          dir="ltr"
          class="sale-input"
          value="${esc(toArabicDigits(String(discountValue)))}"
          aria-label="قيمة الخصم">
      </div>
    </section>
  `;
}

/* المجاميع */

function renderTotals() {
  const t = totals();

  return `
    <section class="n-totals">
      <div class="n-sum-list">
        <div class="n-sum-row">
          <span>قبل الخصم</span>
          <strong data-total="before">${money(t.before)}</strong>
        </div>

        <div class="n-sum-row">
          <span>الخصم</span>
          <strong data-total="discount">${money(t.discount)}</strong>
        </div>

        ${isManager() ? `
          <div class="n-sum-row">
            <span>التكلفة</span>
            <strong data-total="cost">${money(t.cost)}</strong>
          </div>

          <div class="n-sum-row">
            <span>الربح</span>
            <strong data-total="profit">${money(t.profit)}</strong>
          </div>
        ` : ''}

        <div class="n-sum-row n-grand">
          <span>الصافي</span>
          <strong data-total="total">${money(t.total)}</strong>
        </div>
      </div>

      ${paymentMode === 'credit' ? renderDeferredPayment(t) : ''}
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

function renderDeferredPayment(t) {
  const paid = paidValue(t.total);
  const remaining = roundMoney(Math.max(0, t.total - paid));

  return `
    <div class="n-deferred-payment">
      <div class="n-paid-now-head">
        <label class="n-paid-now-label" for="sale-paid-now">
          مدفوع الآن
        </label>

        <input id="sale-paid-now"
          class="n-paid-now-input"
          type="text"
          inputmode="decimal"
          dir="ltr"
          data-field="paid-now"
          value="${esc(toArabicDigits(String(paidNow)))}"
          placeholder="٠">
      </div>

      <button type="button"
        class="n-exact-payment"
        data-action="exact-payment">
        المبلغ بالضبط
      </button>

      <div class="n-quick-payments" aria-label="مبالغ دفع سريعة">
        ${quickPaymentValues(t.total).map(value => `
          <button type="button"
            data-action="quick-payment"
            data-value="${value}">
            ${fmt(value)}
          </button>
        `).join('')}
      </div>

      <div class="n-sum-row">
        <span>الباقي على العميل</span>
        <strong data-total="remaining">${money(remaining)}</strong>
      </div>
    </div>
  `;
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
          <strong>${money(lastResult.total)}</strong>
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
      </div>

      <div class="n-cart-fields">
        <label class="n-cart-customer">
          <span>العميل</span>
          <select data-field="customer"
            aria-label="العميل">
            <option value="">${paymentMode === 'credit'
              ? 'اختر العميل'
              : 'عميل نقدي / اختر عميلًا'}</option>
            ${customerOptions()}
          </select>
        </label>

        <div class="n-payment-switch" aria-label="طريقة الدفع">
          <button type="button"
            data-action="pay-mode"
            data-mode="cash"
            aria-pressed="${paymentMode === 'cash'}"
            class="${paymentMode === 'cash' ? 'active' : ''}">
            مدفوع
          </button>

          <button type="button"
            data-action="pay-mode"
            data-mode="card"
            aria-pressed="${paymentMode === 'card'}"
            class="${paymentMode === 'card' ? 'active' : ''}">
            بطاقة
          </button>

          <button type="button"
            data-action="pay-mode"
            data-mode="credit"
            aria-pressed="${paymentMode === 'credit'}"
            class="${paymentMode === 'credit' ? 'active' : ''}">
            آجل
          </button>
        </div>
      </div>

      ${paymentMode === 'credit' && !customers().length ? `
        <p class="sale-message sale-message-warning">
          لا يوجد عملاء مسجلون. أضف عميلًا من صفحة العملاء أولًا.
        </p>
      ` : ''}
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
      </div>

      <footer class="n-cart-actions">
        <button type="button"
          class="sale-primary"
          data-action="save"
          ${!cart.length || busy || pendingPayload ? 'disabled' : ''}>
          ${busy ? 'جارٍ الحفظ...' : 'حفظ الفاتورة'}
        </button>

        <button type="button"
          class="sale-secondary"
          data-action="clear">
          تفريغ الفاتورة
        </button>
      </footer>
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

function handleBarcode(value) {
  const product = findBarcode(value);

  if (!product) {
    message = 'لم يتم العثور على صنف بهذا الباركود.';
    messageType = 'error';
    render();
    root?.querySelector('[data-field="barcode"]')?.focus();
    return;
  }

  stockProblems = [];
  addItem(product, 'base');

  const input = root?.querySelector('[data-field="barcode"]');
  if (input) input.value = '';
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
      return;
    }

    if (free < 1) {
      message = `الرصيد مش كفاية من ${productName(product)}.`;
      messageType = 'error';
      render();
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

  if (paymentMode === 'credit') {
    payload.paid = paidValue(t.total);
  }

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

  if (paymentMode === 'credit' && !customerId) {
    message = 'اختر العميل للبيع الآجل.';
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

    const response = await fetch('/api/sales', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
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
      throw new Error(
        result.message || result.error || `HTTP ${response.status}`
      );
    }

    lastResult = {
      total: result.sale?.total ?? result.total,
      cost: result.sale?.cost ?? result.cost,
      profit: result.sale?.profit ?? result.profit,
      paid: result.sale?.paid,
      remaining: result.sale?.remaining,
      warnings: result.warnings
    };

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
    render();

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

    paymentMode = ['cash', 'card', 'credit'].includes(selectedMode)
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
      toArabicDigits(String(oil?.grams ?? 0));

    root.querySelector('[data-field="bottle"]').value =
      blend.bottle_id == null ? '' : String(blend.bottle_id);

    root.querySelector('[data-field="alcohol-grams"]').value =
      toArabicDigits(String(blend.alcohol_g ?? 0));

    root.querySelector('[data-field="bottle-price"]').value =
      toArabicDigits(String(blend.sale_price ?? 0));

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
    stockProblems = [];
    cart.splice(index, 1);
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
    clearSale();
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

function refreshLiveSummary() {
  if (!root) return;

  const t = totals();

  const values = {
    before: t.before,
    discount: t.discount,
    cost: t.cost,
    profit: t.profit,
    total: t.total
  };

  Object.entries(values).forEach(([key, value]) => {
    const element = root.querySelector(`[data-total="${key}"]`);

    if (element) {
      element.textContent = money(value);
    }
  });

  const remaining = root.querySelector('[data-total="remaining"]');

  if (remaining) {
    remaining.textContent = money(
      Math.max(0, t.total - paidValue(t.total))
    );
  }

  const switchTotal = root.querySelector('.n-switch-total');

  if (switchTotal) {
    switchTotal.textContent = `${fmt(t.total)} ${currency()}`;
  }

  const line = root.querySelector('.n-grand strong');

  if (line) {
    line.textContent = money(t.total);
  }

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
    const paid = paidValue(t.total);

    const paidEl = root.querySelector('[data-total="paid"]');
    const remainingEl = root.querySelector('[data-total="remaining"]');

    if (paidEl) {
      paidEl.textContent = money(paid);
    }

    if (remainingEl) {
      remainingEl.textContent = money(
        Math.max(0, t.total - paid)
      );
    }

    const remaining = root.querySelector('[data-total="remaining"]');

    if (remaining) {
      remaining.textContent = money(
        Math.max(0, t.total - paid)
      );
    }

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
        priceInput.value = toArabicDigits(
          String(moneyNumber(config.bottle.sale_price))
        );
      }
    }

    updateBottleCost();
  }
}

/* اختصارات لوحة المفاتيح */

function handleKeydown(event) {
  if (!root) return;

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

  if (event.key === 'F2') {
    event.preventDefault();

    if (!busy && cart.length && !pendingPayload) {
      submitSale(false);
    }

    return;
  }

  if (event.key === 'F3') {
    event.preventDefault();
    clearSale();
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
  root.addEventListener('keydown', handleKeydown);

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
  }
}

/* إزالة الشاشة والمستمعات */

export function unmount() {
  if (root) {
    root.removeEventListener('click', handleClick);
    root.removeEventListener('input', handleInput);
    root.removeEventListener('change', handleChange);
    root.removeEventListener('keydown', handleKeydown);
    root.innerHTML = '';
  }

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
