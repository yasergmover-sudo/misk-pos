import { noun } from '/js/plural.js';


'use strict';

import { parseNum } from '../js/number-input.js';
import { navigate } from '../js/router.js';
import { headline, quantity as quantityText, digits } from '../js/money.js';

let mountedContainer = null;
let requestController = null;
let customers = [];
let currency = '';
let totalOutstanding = 0;
let search = '';
let formOpen = false;
let editingId = null;
let form = { name: '', phone: '', note: '' };
let detail = null;
let detailBlends = [];
let dateFrom = '';
let dateTo = '';
let deleteTarget = null;
let shopInfo = { shop_name: '', shop_phone: '', shop_address: '' };
let payForm = {
  saleId: '',
  amount: '',
  method: 'cash',
  note: ''
};
let message = '';
let messageType = 'error';
let busy = false;


const ERROR_LABELS = {
  invalid_name: 'اكتب اسم العميل.',
  invalid_amount: 'المبلغ غير صحيح. اكتب مبلغ أكبر من صفر وأقل من أو يساوي الباقي.',
  nothing_due: 'الفاتورة دي مسددة بالكامل.',
  customer_in_use: 'مش ممكن تحذف عميل عليه فواتير. سيب العميل.',
  no_customer: 'الفاتورة دي مش مربوطة بعميل.',
  not_found: 'العميل أو الفاتورة مش موجودة.',
  invalid_request: 'البيانات غير صحيحة.',
  invalid_phone: 'رقم التليفون غير صحيح. اكتب ٧ إلى ١٥ رقم، ويسمح بمسافات و + في الأول.',
  duplicate_customer: 'في عميل تاني بنفس الاسم والتليفون.',
  payment_failed: 'الدفعة ما اتسجلتش — العملية اترجعت بالكامل. جرّب تاني.',
  forbidden: 'مالكش صلاحية على العملاء.'
};

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(
    /[&<>"']/g,
    character => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[character]
  );
}

function money(value) {
  return headline(Number(value) || 0);
}

function moneyText(value) {
  return `${money(value)} ${escapeHtml(currency)}`;
}

function invoiceLabel(sale) {
  // the number stored on the sale, the same one الفواتير والمرتجعات shows
  if (sale && sale.invoice_no != null && sale.invoice_no !== '') {
    return String(sale.invoice_no).padStart(3, '0');
  }

  return sale ? digits(String(sale.id)) : '';
}

function dateLabel(value) {
  if (!value) return '—';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return '—';

  const parts = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);

  const get = type => parts.find(part => part.type === type)?.value || '';

  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`;
}

function dateHtml(value) {
  return `<bdi dir="ltr">${escapeHtml(dateLabel(value))}</bdi>`;
}

function normalize(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .trim()
    .toLowerCase();
}

function filtered() {
  const q = normalize(search);

  if (!q) return customers;

  return customers.filter(customer =>
    normalize(customer.name).includes(q) ||
    normalize(customer.phone).includes(q)
  );
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    },
    signal: requestController?.signal
  });

  let body = {};

  try {
    body = await response.json();
  } catch {
    body = {};
  }

  if (!response.ok) {
    const error = new Error(body.error || `HTTP ${response.status}`);
    error.code = body.error || '';
    error.status = response.status;
    throw error;
  }

  return body;
}

function showError(error, fallback) {
  return ERROR_LABELS[error.code] || `${fallback}: ${error.message}`;
}

async function load() {
  const data = await api('/api/customers');

  customers = Array.isArray(data.customers) ? data.customers : [];
  currency = data.currency || '';
  totalOutstanding = Number(data.total_outstanding) || 0;
}

async function loadDetail(id, options = {}) {
  const params = new URLSearchParams();

  if (dateFrom) params.set('from', dateFrom);
  if (dateTo) params.set('to', dateTo);

  const query = params.toString();
  const data = await api(`/api/customers/${id}${query ? `?${query}` : ''}`);

  detail = {
    ...data,
    sales: Array.isArray(data.sales) ? data.sales : [],
    payments: Array.isArray(data.payments) ? data.payments : [],
    ledger: Array.isArray(data.ledger) ? data.ledger : []
  };

  if (!options.keepDates) {
    dateFrom = String(data.from || '');
    dateTo = String(data.to || '');
  }

  currency = data.currency || currency;

  payForm = {
    saleId: '',
    amount: '',
    method: 'cash',
    note: ''
  };

  detailBlends = [];

  try {
    const blendsResponse = await api(`/api/customers/${id}/blends`);
    if (blendsResponse && Array.isArray(blendsResponse.blends)) {
      detailBlends = blendsResponse.blends;
    }
  } catch {
    detailBlends = [];
  }
}


function renderCustomerRow(customer) {
  const balance = Number(customer.balance) || 0;
  const id = escapeHtml(customer.id);

  return `
    <tr>
      <td>
        <strong class="customers-name">${escapeHtml(customer.name)}</strong>
        <span class="customers-muted">
          ${digits(String(customer.sales_count || 0))} ${noun(customer.sales_count || 0, 'invoice')}
        </span>
      </td>
      <td>
        ${customer.phone
          ? `<bdi dir="ltr">${escapeHtml(customer.phone)}</bdi>`
          : '—'}
      </td>
      <td class="${balance > 0 ? 'negative' : ''}">
        ${moneyText(balance)}
      </td>
      <td>
        <div class="customers-actions">
          <button type="button" class="customers-btn customers-btn-pay"
            data-pay="${id}" ${balance > 0 ? '' : 'disabled aria-disabled="true"'}>دفعة</button>
          <button type="button" class="customers-btn customers-btn-primary"
            data-detail="${id}">كشف الحساب</button>
          <button type="button" class="customers-btn"
            data-edit="${id}">تعديل</button>
          <button type="button" class="customers-btn customers-btn-danger"
            data-delete="${id}">حذف</button>
        </div>
      </td>
    </tr>
  `;
}

function renderCustomerCard(customer) {
  const balance = Number(customer.balance) || 0;
  const id = escapeHtml(customer.id);

  return `
    <article class="customers-card">
      <div class="customers-card-head">
        <div>
          <div class="customers-card-name">${escapeHtml(customer.name)}</div>
          <span class="customers-muted">
            ${digits(String(customer.sales_count || 0))} فاتورة
          </span>
        </div>
        <div class="customers-card-balance">
          <span class="customers-muted">الرصيد</span>
          <strong class="${balance > 0 ? 'negative' : ''}">
            ${moneyText(balance)}
          </strong>
        </div>
      </div>

      <div class="customers-card-meta">
        <div>
          <span>التليفون</span>
          <strong>
            ${customer.phone
              ? `<bdi dir="ltr">${escapeHtml(customer.phone)}</bdi>`
              : '—'}
          </strong>
        </div>
        <div>
          <span>آخر فاتورة</span>
          <strong>${dateHtml(customer.last_sale_at)}</strong>
        </div>
      </div>

      <div class="customers-actions">
        <button type="button" class="customers-btn customers-btn-pay"
          data-pay="${id}" ${balance > 0 ? '' : 'disabled aria-disabled="true"'}>دفعة</button>
        <button type="button" class="customers-btn customers-btn-primary"
          data-detail="${id}">كشف الحساب</button>
        <button type="button" class="customers-btn"
          data-edit="${id}">تعديل</button>
        <button type="button" class="customers-btn customers-btn-danger"
          data-delete="${id}">حذف</button>
      </div>
    </article>
  `;
}

function paymentRows() {
  if (!detail) return [];

  const sales = detail.sales;
  const payments = detail.payments;

  const saleMap = new Map(
    sales.map(sale => [String(sale.id), sale])
  );

  const grouped = new Map();

  for (const payment of payments) {
    const key = String(payment.sale_id);

    if (!grouped.has(key)) grouped.set(key, []);

    grouped.get(key).push(payment);
  }

  const result = [];

  for (const payment of payments) {
    const sale = saleMap.get(String(payment.sale_id));

    if (!sale) continue;

    const related = grouped.get(String(payment.sale_id)) || [];

    const laterPayments = related.filter(other => {
      const time = String(other.at || '').localeCompare(String(payment.at || ''));

      if (time > 0) return true;
      if (time < 0) return false;

      return Number(other.id) > Number(payment.id);
    });

    const remainingAfter =
      (Number(sale.remaining) || 0) +
      laterPayments.reduce(
        (sum, item) => sum + (Number(item.amount) || 0),
        0
      );

    result.push({
      payment,
      sale,
      remainingAfter
    });
  }

  return result.sort((a, b) => {
    const time = String(b.payment.at || '')
      .localeCompare(String(a.payment.at || ''));

    return time || Number(b.payment.id) - Number(a.payment.id);
  });
}

const LEDGER_LABELS = {
  opening: 'رصيد افتتاحي',
  sale: 'فاتورة',
  sale_paid: 'مدفوع مع الفاتورة',
  payment: 'دفعة',
  return: 'مرتجع',
  return_alloc: 'مرتجع مخصوم من فاتورة',
  refund_paid: 'استرداد نقدي',
  sale_cancelled: 'فاتورة ملغية'
};

function renderStatement() {
  const ledger = Array.isArray(detail?.ledger) ? detail.ledger : [];

  if (!ledger.length) {
    return '<p class="customers-note">مفيش حركات في الفترة دي.</p>';
  }

  return `
    <div class="customers-table-wrap">
      <table class="customers-table customers-ledger">
        <thead>
          <tr>
            <th>التاريخ</th>
            <th>النوع</th>
            <th>المرجع</th>
            <th>مدين</th>
            <th>دائن</th>
            <th>الرصيد</th>
          </tr>
        </thead>
        <tbody>
          ${ledger.map(row => `
            <tr class="${row.kind === 'opening' ? 'customers-ledger-opening' : ''}">
              <td>${row.at ? dateHtml(row.at) : '—'}</td>
              <td>${escapeHtml(LEDGER_LABELS[row.kind] || row.kind || '—')}</td>
              <td>${row.ref ? `<bdi dir="ltr">${escapeHtml(row.ref)}</bdi>` : '—'}</td>
              <td>${Number(row.debit) ? moneyText(row.debit) : '—'}</td>
              <td>${Number(row.credit) ? moneyText(row.credit) : '—'}</td>
              <td>${moneyText(row.balance)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderStatementTools() {
  return `
    <div class="customers-statement-tools statement-print-tools">
      <label class="customers-field customers-field-date">
        <span>من</span>
        <input type="date" dir="ltr" data-detail-from value="${escapeHtml(dateFrom)}">
      </label>

      <label class="customers-field customers-field-date">
        <span>إلى</span>
        <input type="date" dir="ltr" data-detail-to value="${escapeHtml(dateTo)}">
      </label>

      <button type="button" class="customers-btn customers-btn-ghost" data-detail-reset>
        كل الفترة
      </button>

      <button type="button" class="customers-btn customers-btn-ghost" data-detail-print>
        طباعة
      </button>

      <button type="button" class="customers-btn customers-btn-primary" data-new-invoice>
        + فاتورة جديدة
      </button>
    </div>
  `;
}

function renderSales() {
  if (!detail.sales.length) {
    return '<p class="customers-note">مفيش فواتير.</p>';
  }

  return `
    <div class="customers-table-wrap">
      <table class="customers-table">
        <thead>
          <tr>
            <th>التاريخ</th>
            <th>الفاتورة</th>
            <th>الإجمالي</th>
            <th>المدفوع</th>
            <th>الباقي</th>
            <th>إجراء</th>
          </tr>
        </thead>
        <tbody>
          ${detail.sales.map(sale => {
            const remaining = Number(sale.remaining) || 0;
            const selected = String(payForm.saleId) === String(sale.id);

            return `
              <tr>
                <td>${dateHtml(sale.at)}</td>
                <td>${escapeHtml(invoiceLabel(sale))}</td>
                <td>${moneyText(sale.total)}</td>
                <td>${moneyText(sale.paid)}</td>
                <td class="${remaining > 0 ? 'negative' : ''}">
                  ${moneyText(remaining)}
                </td>
                <td>
                  ${remaining > 0 ? `
                    <button type="button"
                      class="customers-btn ${selected ? 'customers-btn-primary' : ''}"
                      data-pick-sale="${escapeHtml(sale.id)}">
                      ${selected ? 'محدد' : 'استلام مبلغ'}
                    </button>
                  ` : '—'}
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderPaymentForm() {
  const openSales = detail.sales.filter(
    sale => Number(sale.remaining) > 0
  );

  if (!openSales.length) {
    return '<p class="customers-note">مفيش مبالغ متبقية على العميل.</p>';
  }

  const selectedSale = openSales.find(
    sale => String(sale.id) === String(payForm.saleId)
  );

  return `
    <section class="customers-payment">
      <h3>استلام مبلغ من العميل</h3>

      <form data-pay-form class="customers-payment-form">
        <label class="customers-field">
          <span>الفاتورة</span>
          <select data-pay-field="sale" required>
            <option value="">اختر الفاتورة</option>
            ${openSales.map(sale => `
              <option value="${escapeHtml(sale.id)}"
                ${String(payForm.saleId) === String(sale.id) ? 'selected' : ''}>
                ${digits(String(sale.id))} — باقي ${money(sale.remaining)} ${escapeHtml(currency)}
              </option>
            `).join('')}
          </select>
        </label>

        <label class="customers-field">
          <span>المبلغ</span>
          <input type="text" inputmode="decimal" dir="ltr"
            data-pay-field="amount"
            value="${escapeHtml(payForm.amount)}"
            placeholder="0.00"
            required>
        </label>

        <label class="customers-field">
          <span>الطريقة</span>
          <select data-pay-field="method">
            <option value="cash" ${payForm.method === 'cash' ? 'selected' : ''}>
              نقدي
            </option>
            <option value="transfer" ${payForm.method === 'transfer' ? 'selected' : ''}>
              تحويل
            </option>
          </select>
        </label>

        <label class="customers-field">
          <span>ملاحظة</span>
          <input type="text" data-pay-field="note"
            value="${escapeHtml(payForm.note)}">
        </label>

        ${selectedSale ? `
          <p class="customers-note">
            الباقي على الفاتورة:
            <strong>${moneyText(selectedSale.remaining)}</strong>
          </p>
        ` : ''}

        <button type="submit"
          class="customers-btn customers-btn-primary"
          ${busy || !payForm.saleId ? 'disabled' : ''}>
          استلام مبلغ
        </button>
      </form>
    </section>
  `;
}

function renderBlends() {
  if (!Array.isArray(detailBlends) || detailBlends.length === 0) {
    return `
      <section class="customers-blends">
        <h3>تركيباته المحفوظة</h3>
        <p class="customers-blends-empty">مفيش تركيبات محفوظة</p>
      </section>
    `;
  }

  return `
    <section class="customers-blends">
      <h3>تركيباته المحفوظة</h3>
      <div class="customers-blends-list">
        ${detailBlends.map(blend => {
          const oils = Array.isArray(blend.oils) ? blend.oils : [];
          const oilsText = oils.length
            ? oils
                .map(oil => {
                  const name = oil && oil.name ? String(oil.name) : '—';
                  const ml = oil && oil.ml != null ? Number(oil.ml) : null;
                  return ml != null && Number.isFinite(ml)
                    ? `${escapeHtml(name)} ${quantityText(ml)} مل`
                    : escapeHtml(name);
                })
                .join(' · ')
            : '—';

          const alcoholText = blend.alcohol_g != null && Number(blend.alcohol_g) > 0
            ? ` · كحول ${quantityText(blend.alcohol_g)} مل`
            : '';

          const bagText = blend.bag_qty != null && Number(blend.bag_qty) > 0
            ? ` · أكياس ${quantityText(blend.bag_qty)}`
            : '';

          const priceText = blend.sale_price != null && Number(blend.sale_price) > 0
            ? moneyText(blend.sale_price)
            : '—';

          return `
            <article class="customers-blend">
              <div class="customers-blend-main">
                <strong class="customers-blend-name">${escapeHtml(blend.name || '—')}</strong>
                <p class="customers-blend-recipe">
                  ${oilsText}${alcoholText}${bagText}
                </p>
              </div>
              <div class="customers-blend-price">
                <span>آخر سعر</span>
                <strong>${priceText}</strong>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    </section>
  `;
}

function renderDetail() {
  if (!detail) return '';

  const customer = detail.customer || {};
  const totals = detail.totals || {};
  const balance = Number(totals.outstanding) || 0;

  return `
    <section class="customers-panel customers-detail statement-print" data-detail-panel>
      <header class="statement-print-header">
        <h2>${escapeHtml(shopInfo.shop_name || 'مسك للعطور')}</h2>
        <p class="statement-print-shop">
          ${[
            shopInfo.shop_phone ? `ت: <bdi dir="ltr">${escapeHtml(shopInfo.shop_phone)}</bdi>` : '',
            shopInfo.shop_address ? escapeHtml(shopInfo.shop_address) : ''
          ].filter(Boolean).join(' · ') || '—'}
        </p>
        <div class="statement-print-meta">
          <span>كشف حساب عميل</span>
          <span>العميل: <strong>${escapeHtml(customer.name)}</strong></span>
          <span>الفترة: ${escapeHtml(dateFrom || 'من البداية')} — ${escapeHtml(dateTo || 'لليوم')}</span>
        </div>
      </header>

      <header class="customers-detail-head no-print">
        <div>
          <h2>كشف حساب: ${escapeHtml(customer.name)}</h2>
          <p>
            ${customer.phone
              ? `<bdi dir="ltr">${escapeHtml(customer.phone)}</bdi>`
              : '—'}
            · إجمالي المبيعات ${moneyText(totals.sales_total)}
          </p>
          <p>${escapeHtml(customer.note || '')}</p>
        </div>

        <div class="customers-detail-balance">
          <span>الرصيد</span>
          <strong class="${balance > 0 ? 'negative' : ''}">
            ${moneyText(balance)}
          </strong>
        </div>

        <button type="button"
          class="customers-btn customers-btn-ghost"
          data-close-detail>إغلاق</button>
      </header>

      ${renderStatementTools()}

      <div class="no-print">
        ${renderPaymentForm()}
      </div>

      <div class="no-print">
        ${renderBlends()}
      </div>

      <div class="no-print">
        <h3>الفواتير</h3>
        ${renderSales()}
      </div>

      <div>
        <h3>الحركة والرصيد الجاري</h3>
        ${renderStatement()}
      </div>

      <p class="statement-print-footer">
        الرصيد النهائي:
        <strong class="${balance > 0 ? 'negative' : ''}">${moneyText(balance)}</strong>
      </p>
    </section>
  `;
}

function renderModal() {
  if (!formOpen) return '';

  return `
    <div class="customers-modal-backdrop" data-modal-backdrop>
      <section class="customers-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="customers-modal-title">

        <h2 id="customers-modal-title">
          ${editingId ? 'تعديل عميل' : 'عميل جديد'}
        </h2>

        <form data-customer-form>
          <div class="customers-row">
            <label class="customers-field customers-field-full">
              <span>الاسم</span>
              <input type="text"
                data-form-field="name"
                value="${escapeHtml(form.name)}"
                maxlength="120"
                required
                autofocus>
            </label>

            <label class="customers-field">
              <span>التليفون</span>
              <input type="tel"
                dir="ltr"
                data-form-field="phone"
                value="${escapeHtml(form.phone)}"
                maxlength="40">
            </label>

            <label class="customers-field customers-field-full">
              <span>العنوان</span>
              <input type="text"
                data-form-field="address"
                value="${escapeHtml(form.address || '')}"
                disabled
                aria-label="العنوان">
            </label>

            <label class="customers-field customers-field-full">
              <span>ملاحظة</span>
              <input type="text"
                data-form-field="note"
                value="${escapeHtml(form.note)}"
                maxlength="300">
            </label>
          </div>

          <div class="customers-modal-footer">
            <button type="submit"
              class="customers-btn customers-btn-primary"
              ${busy ? 'disabled' : ''}>
              ${editingId ? 'حفظ التعديلات' : 'حفظ'}
            </button>

            <button type="button"
              class="customers-btn"
              data-close-modal
              ${busy ? 'disabled' : ''}>
              إغلاق
            </button>
          </div>
        </form>
      </section>
    </div>
  `;
}

function render() {
  if (!mountedContainer) return;

  const list = filtered();

  document.dispatchEvent(new CustomEvent('misk:pagesubtitle', {
    detail: {
      text: `${digits(String(customers.length))} ${noun(customers.length, 'customer')} · إجمالي الآجل ${moneyText(totalOutstanding)}`
    }
  }));

  const subtitleText = `${digits(String(customers.length))} ${noun(customers.length, 'customer')} · إجمالي الآجل ${moneyText(totalOutstanding)}`;

  mountedContainer.innerHTML = `
    <section class="customers-page" dir="rtl">

      <header class="customers-header">

        <div class="customers-header-title">
          <h1 class="customers-header-heading">العملاء</h1>
          <p class="customers-header-subtitle" data-role="customers-subtitle">${subtitleText}</p>
        </div>

        <div class="customers-header-actions">
          <input type="search"
            class="customers-search"
            data-search
            value="${escapeHtml(search)}"
            placeholder="ابحث بالاسم أو التليفون"
            aria-label="ابحث بالاسم أو التليفون">

          <button type="button"
            class="customers-btn customers-btn-primary"
            data-new>
            + عميل جديد
          </button>
        </div>
      </header>

      ${message ? `
        <div class="customers-message ${messageType}" role="alert">
          ${escapeHtml(message)}
        </div>
      ` : ''}

      ${renderDetail()}

      <section class="customers-panel">
        ${list.length ? `
          <div class="customers-table-desktop customers-table-wrap">
            <table class="customers-table">
              <thead>
                <tr>
                  <th>الاسم</th>
                  <th>التليفون</th>
                  <th>الرصيد</th>
                  <th>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                ${list.map(renderCustomerRow).join('')}
              </tbody>
            </table>
          </div>

          <div class="customers-cards">
            ${list.map(renderCustomerCard).join('')}
          </div>
        ` : `
          <p class="customers-note">
            مفيش عملاء. اضغط + عميل جديد.
          </p>
        `}
      </section>

      ${renderModal()}
      ${renderDeleteModal()}
    </section>
  `;
}

function setMessage(text, type = 'error') {
  message = text;
  messageType = type;
}

function openNewForm() {
  editingId = null;
  form = { name: '', phone: '', note: '', address: '' };
  formOpen = true;
  message = '';
  render();

  mountedContainer?.querySelector('[data-form-field="name"]')?.focus();
}

function openEditForm(id) {
  const customer = customers.find(
    item => String(item.id) === String(id)
  );

  if (!customer) return;

  editingId = customer.id;
  formOpen = true;

  form = {
    name: customer.name || '',
    phone: customer.phone || '',
    note: customer.note || '',
    address: ''
  };

  message = '';
  render();

  mountedContainer?.querySelector('[data-form-field="name"]')?.focus();
}

function closeModal() {
  formOpen = false;
  editingId = null;
  form = { name: '', phone: '', note: '', address: '' };
  render();
}

async function saveCustomer() {
  const name = String(form.name || '').trim();

  if (!name) {
    setMessage(ERROR_LABELS.invalid_name);
    render();
    return;
  }

  const editedId = editingId;
  const path = editedId
    ? `/api/customers/${editedId}`
    : '/api/customers';

  busy = true;
  render();

  try {
    await api(path, {
      method: editedId ? 'PUT' : 'POST',
      body: JSON.stringify({
        name,
        phone: String(form.phone || '').trim(),
        note: String(form.note || '').trim()
      })
    });

    formOpen = false;
    editingId = null;
    form = { name: '', phone: '', note: '', address: '' };

    await load();

    if (editedId && detail?.customer?.id === editedId) {
      await loadDetail(editedId);
    }

    setMessage(
      editedId ? 'تم تعديل العميل.' : 'تم إضافة العميل.',
      'success'
    );
  } catch (error) {
    setMessage(showError(error, 'تعذّر الحفظ'));
  } finally {
    busy = false;
    render();
  }
}

function renderDeleteModal() {
  if (!deleteTarget) return '';

  return `
    <div class="customers-modal-backdrop" data-delete-backdrop>
      <section class="customers-modal customers-delete-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="customers-delete-title">

        <h2 id="customers-delete-title">حذف عميل</h2>

        <p class="customers-delete-text">
          متأكد إنك عايز تحذف
          <strong>${escapeHtml(deleteTarget.name)}</strong>؟
          الحذف ما ينفعش يترجع.
        </p>

        <div class="customers-modal-footer">
          <button type="button"
            class="customers-btn customers-btn-danger"
            data-confirm-delete
            ${busy ? 'disabled' : ''}>
            احذف
          </button>

          <button type="button"
            class="customers-btn"
            data-cancel-delete
            ${busy ? 'disabled' : ''}>
            إلغاء
          </button>
        </div>
      </section>
    </div>
  `;
}

function askDeleteCustomer(id) {
  const customer = customers.find(
    item => String(item.id) === String(id)
  );

  if (!customer) return;

  deleteTarget = { id: customer.id, name: customer.name };
  render();
}

async function confirmDeleteCustomer() {
  const target = deleteTarget;

  if (!target) return;

  busy = true;
  render();

  try {
    await api(`/api/customers/${target.id}`, {
      method: 'DELETE'
    });

    if (String(detail?.customer?.id) === String(target.id)) {
      detail = null;
    }

    deleteTarget = null;

    await load();

    setMessage('تم حذف العميل.', 'success');
  } catch (error) {
    setMessage(showError(error, 'تعذّر الحذف'));
  } finally {
    busy = false;
    render();
  }
}

async function openDetail(id) {
  dateFrom = '';
  dateTo = '';
  busy = true;
  message = '';
  render();

  try {
    await loadDetail(id);
  } catch (error) {
    setMessage(showError(error, 'تعذّر تحميل الكشف'));
  } finally {
    busy = false;
    render();
  }
}

function pickSale(id) {
  const sale = detail?.sales.find(
    item => String(item.id) === String(id)
  );

  if (!sale || Number(sale.remaining) <= 0) return;

  payForm.saleId = String(sale.id);
  payForm.amount = '';
  render();
}

async function submitPayment() {
  const saleId = payForm.saleId;
  const sale = detail?.sales.find(
    item => String(item.id) === String(saleId)
  );

  if (!sale || Number(sale.remaining) <= 0) {
    setMessage('اختر الفاتورة.');
    render();
    return;
  }

  const parsed = parseNum(payForm.amount);
  const amount = Math.round(
    (parsed + Number.EPSILON) * 100
  ) / 100;

  if (!Number.isFinite(amount) || amount <= 0 ||
      amount > Number(sale.remaining)) {
    setMessage(ERROR_LABELS.invalid_amount);
    render();
    return;
  }

  const customerId = detail.customer.id;

  busy = true;
  render();

  try {
    const result = await api(`/api/sales/${saleId}/pay`, {
      method: 'POST',
      body: JSON.stringify({
        amount,
        method: payForm.method,
        note: String(payForm.note || '').trim()
      })
    });

    await load();
    await loadDetail(customerId);

    setMessage(
      `تم تسجيل دفعة ${money(amount)} ${currency}.`,
      'success'
    );
  } catch (error) {
    setMessage(showError(error, 'تعذّر تسجيل الدفعة'));
  } finally {
    busy = false;
    render();
  }
}


/* ── بند ١٥: دفعة من سطر العميل من غير ما تفتح شاشة العميل ── */

let payDialogState = null;
let payDialogHost = null;
let payDialogReturnFocus = null;

function payDialogMarkup() {
  const st = payDialogState;
  if (!st) return '';

  const title = `دفعة من ${escapeHtml(st.customerName || 'العميل')}`;

  let body = '';

  if (st.loading) {
    body = '<p class="pay-dialog-note">جاري التحميل...</p>';
  } else if (!st.sales.length) {
    body = '<p class="pay-dialog-note">مفيش فواتير عليها باقي</p>';
  } else {
    const saleBlock = st.sales.length === 1
      ? `<p class="pay-dialog-sale">فاتورة <bdi class="num">${escapeHtml(invoiceLabel(st.sales[0]))}</bdi> — باقي <bdi class="num">${money(st.sales[0].remaining)}</bdi> ${escapeHtml(currency)}</p>`
      : `<label class="pay-dialog-field">
           <span>الفاتورة</span>
           <select class="pay-dialog-input" data-pay-field="saleId">
             ${st.sales.map(sale => `
               <option value="${escapeHtml(String(sale.id))}" ${String(sale.id) === String(st.saleId) ? 'selected' : ''}>
                 ${escapeHtml(invoiceLabel(sale))} — باقي ${money(sale.remaining)} ${escapeHtml(currency)}
               </option>`).join('')}
           </select>
         </label>`;

    body = `
      ${saleBlock}
      <label class="pay-dialog-field">
        <span>المبلغ</span>
        <input type="text" inputmode="decimal" dir="ltr" class="pay-dialog-input"
          data-pay-field="amount" value="${escapeHtml(String(st.amount))}">
      </label>
      <label class="pay-dialog-field">
        <span>الطريقة</span>
        <select class="pay-dialog-input" data-pay-field="method">
          <option value="cash" ${st.method === 'cash' ? 'selected' : ''}>نقدي</option>
          <option value="transfer" ${st.method === 'transfer' ? 'selected' : ''}>تحويل</option>
        </select>
      </label>
      <label class="pay-dialog-field">
        <span>ملاحظة</span>
        <input type="text" class="pay-dialog-input" data-pay-field="note"
          value="${escapeHtml(st.note)}">
      </label>
      <div class="pay-dialog-actions">
        <button type="button" class="customers-btn customers-btn-primary" data-pay-save>حفظ الدفعة</button>
        <button type="button" class="customers-btn" data-pay-cancel>إلغاء</button>
      </div>
    `;
  }

  return `
    <div class="pay-dialog-card" data-pay-dialog role="dialog" aria-modal="true" aria-labelledby="payDialogTitle">
      <h2 class="pay-dialog-title" id="payDialogTitle">${title}</h2>
      ${body}
      ${st.loading || !st.sales.length ? `
        <div class="pay-dialog-actions">
          <button type="button" class="customers-btn" data-pay-cancel>إغلاق</button>
        </div>` : ''}
    </div>
  `;
}

function renderPayDialog() {
  if (!payDialogHost || !payDialogState) return;

  payDialogHost.innerHTML = payDialogMarkup();

  const amountEl = payDialogHost.querySelector('[data-pay-field="amount"]');
  if (amountEl) {
    amountEl.addEventListener('input', () => {
      if (payDialogState) payDialogState.amount = amountEl.value;
    });
  }

  const saleEl = payDialogHost.querySelector('[data-pay-field="saleId"]');
  if (saleEl) {
    saleEl.addEventListener('change', () => {
      if (!payDialogState) return;
      payDialogState.saleId = saleEl.value;
      const sale = payDialogState.sales.find(item => String(item.id) === String(saleEl.value));
      if (sale) {
        payDialogState.amount = String(Number(sale.remaining));
        const a = payDialogHost.querySelector('[data-pay-field="amount"]');
        if (a) a.value = payDialogState.amount;
      }
    });
  }

  const methodEl = payDialogHost.querySelector('[data-pay-field="method"]');
  if (methodEl) {
    methodEl.addEventListener('change', () => {
      if (payDialogState) payDialogState.method = methodEl.value;
    });
  }

  const noteEl = payDialogHost.querySelector('[data-pay-field="note"]');
  if (noteEl) {
    noteEl.addEventListener('input', () => {
      if (payDialogState) payDialogState.note = noteEl.value;
    });
  }
}

function closePayDialog() {
  if (!payDialogState && !payDialogHost) return;

  const returnEl = payDialogReturnFocus;

  payDialogState = null;
  payDialogReturnFocus = null;

  if (payDialogHost) {
    payDialogHost.remove();
    payDialogHost = null;
  }

  document.removeEventListener('keydown', payDialogKeydown, true);

  if (returnEl && typeof returnEl.focus === 'function' && document.contains(returnEl)) {
    returnEl.focus();
  }
}

function payDialogKeydown(event) {
  if (event.key !== 'Escape' || !payDialogState) return;

  event.preventDefault();
  event.stopPropagation();
  closePayDialog();
}

async function openPayDialog(customerId, triggerEl) {
  const customer = customers.find(item => String(item.id) === String(customerId));

  payDialogReturnFocus = triggerEl || document.activeElement;

  payDialogState = {
    customerId,
    customerName: customer ? (customer.name || '') : '',
    loading: true,
    sales: [],
    saleId: null,
    amount: '',
    method: 'cash',
    note: ''
  };

  if (!payDialogHost) {
    payDialogHost = document.createElement('div');
    payDialogHost.className = 'pay-dialog-overlay';
    payDialogHost.setAttribute('data-pay-dialog-overlay', '');
    // الديالوج بيتضاف على body، فالكليك بتاعه لازم يتسمع هنا مش على حاوية الصفحة
    payDialogHost.addEventListener('click', event => {
      if (event.target.closest('[data-pay-save]')) {
        submitPayDialog();
        return;
      }

      if (event.target.closest('[data-pay-cancel]')) {
        closePayDialog();
        return;
      }

      if (event.target === payDialogHost) {
        closePayDialog();
      }
    });
    document.body.appendChild(payDialogHost);
  }

  renderPayDialog();
  document.addEventListener('keydown', payDialogKeydown, true);

  try {
    const data = await api(`/api/customers/${encodeURIComponent(customerId)}`);
    const openSales = (data.sales || []).filter(sale => Number(sale.remaining) > 0);

    if (!payDialogState) return;

    payDialogState.loading = false;
    payDialogState.sales = openSales;

    if (openSales.length) {
      payDialogState.saleId = String(openSales[0].id);
      payDialogState.amount = String(Number(openSales[0].remaining));
    }

    renderPayDialog();

    const amountEl = payDialogHost.querySelector('[data-pay-field="amount"]');
    if (amountEl) {
      amountEl.focus();
      if (typeof amountEl.select === 'function') amountEl.select();
    }
  } catch (error) {
    if (!payDialogState) return;

    payDialogState.loading = false;
    payDialogState.sales = [];
    renderPayDialog();
    setMessage(showError(error, 'تعذّر تحميل الفواتير'));
  }
}

async function submitPayDialog() {
  if (!payDialogState || payDialogState.loading || !payDialogState.sales.length) return;

  const state = payDialogState;
  const sale = state.sales.find(item => String(item.id) === String(state.saleId));

  if (!sale) return;

  const parsed = parseNum(String(state.amount || ''));
  const amount = Math.round((parsed + Number.EPSILON) * 100) / 100;

  if (!Number.isFinite(amount) || amount <= 0) {
    setMessage(ERROR_LABELS.invalid_amount);
    return;
  }

  if (amount > Number(sale.remaining)) {
    setMessage(ERROR_LABELS.invalid_amount);
    return;
  }

  try {
    await api(`/api/sales/${sale.id}/pay`, {
      method: 'POST',
      body: JSON.stringify({
        amount,
        method: state.method,
        note: String(state.note || '').trim()
      })
    });

    await load();

    closePayDialog();
    render();
    setMessage(`تم تسجيل دفعة ${money(amount)} ${currency}.`, 'success');
  } catch (error) {
    setMessage(showError(error, 'تعذّر تسجيل الدفعة'));
  }
}

function handleClick(event) {
  const target = event.target;

  if (target.closest('[data-pay]')) {
    const button = target.closest('[data-pay]');
    if (button.disabled || button.getAttribute('aria-disabled') === 'true') return;
    openPayDialog(button.dataset.pay, button);
    return;
  }

  if (target.closest('[data-pay-cancel]')) {
    closePayDialog();
    return;
  }

  if (target.closest('[data-pay-save]')) {
    submitPayDialog();
    return;
  }

  if (target.hasAttribute && target.hasAttribute('data-pay-dialog-overlay')) {
    closePayDialog();
    return;
  }

  if (target.closest('[data-new]')) {
    openNewForm();
    return;
  }

  if (target.closest('[data-close-modal]') ||
      target.matches('[data-modal-backdrop]')) {
    if (!busy) closeModal();
    return;
  }

  if (target.closest('[data-close-detail]')) {
    detail = null;
    render();
    return;
  }

  const edit = target.closest('[data-edit]');

  if (edit) {
    openEditForm(edit.dataset.edit);
    return;
  }

  const remove = target.closest('[data-delete]');

  if (remove) {
    askDeleteCustomer(Number(remove.dataset.delete));
    return;
  }

  if (target.closest('[data-confirm-delete]')) {
    if (!busy) confirmDeleteCustomer();
    return;
  }

  if (target.closest('[data-cancel-delete]') ||
      (target.hasAttribute && target.hasAttribute('data-delete-backdrop'))) {
    if (!busy) {
      deleteTarget = null;
      render();
    }
    return;
  }

  if (target.closest('[data-detail-print]')) {
    window.print();
    return;
  }

  if (target.closest('[data-new-invoice]')) {
    const customerId = detail?.customer?.id;

    if (customerId != null) {
      try {
        sessionStorage.setItem('misk_sale_customer', String(customerId));
      } catch {
        /* التخزين المحلي مش متاح — البيع هيفتح من غير تحديد العميل */
      }
    }

    navigate('sale');
    return;
  }

  if (target.closest('[data-detail-reset]')) {
    const customerId = detail?.customer?.id;

    dateFrom = '';
    dateTo = '';

    if (customerId != null) {
      openDetail(customerId);
    }

    return;
  }

  const detailButton = target.closest('[data-detail]');

  if (detailButton) {
    openDetail(Number(detailButton.dataset.detail));
    return;
  }

  const saleButton = target.closest('[data-pick-sale]');

  if (saleButton) {
    pickSale(saleButton.dataset.pickSale);
  }
}

function handleInput(event) {
  const target = event.target;

  if (target.matches('[data-search]')) {
    search = target.value;

    const position = target.selectionStart;

    render();

    const input = mountedContainer.querySelector('[data-search]');

    if (input) {
      input.focus();

      if (position !== null) {
        input.setSelectionRange(position, position);
      }
    }

    return;
  }

  const field = target.dataset.formField;

  if (field) {
    form[field] = target.value;
    return;
  }

  const payField = target.dataset.payField;

  if (payField) {
    payForm[payField] = target.value;
  }
}

async function handleChange(event) {
  const target = event.target;

  if (target.hasAttribute('data-detail-from') ||
      target.hasAttribute('data-detail-to')) {
    const customerId = detail?.customer?.id;

    dateFrom = mountedContainer?.querySelector('[data-detail-from]')?.value || '';
    dateTo = mountedContainer?.querySelector('[data-detail-to]')?.value || '';

    if (customerId == null) return;

    busy = true;
    render();

    try {
      await loadDetail(customerId, { keepDates: true });
    } catch (error) {
      setMessage(showError(error, 'تعذّر تحميل الكشف'));
    } finally {
      busy = false;
      render();
    }

    return;
  }

  const field = target.dataset.payField;

  if (field) {
    payForm[field] = event.target.value;

    if (field === 'sale') {
      payForm.saleId = event.target.value;
      payForm.amount = '';
      render();
    }
  }
}

async function handleSubmit(event) {
  event.preventDefault();

  if (event.target.matches('[data-customer-form]')) {
    await saveCustomer();
    return;
  }

  if (event.target.matches('[data-pay-form]')) {
    await submitPayment();
  }
}

export async function mount(container) {
  mountedContainer = container;

  requestController?.abort();
  requestController = new AbortController();

  customers = [];
  currency = '';
  totalOutstanding = 0;
  search = '';
  formOpen = false;
  editingId = null;
  detail = null;
  dateFrom = '';
  dateTo = '';
  deleteTarget = null;
  message = '';
  busy = false;


  container.innerHTML = `
    <div class="customers-loading">
      جارٍ التحميل...
    </div>
  `;

  container.addEventListener('click', handleClick);
  container.addEventListener('input', handleInput);
  container.addEventListener('change', handleChange);
  container.addEventListener('submit', handleSubmit);

  try {
    await load();

    try {
      const shopResponse = await api('/api/shop-info');

      shopInfo = {
        shop_name: String(shopResponse.shop_name || ''),
        shop_phone: String(shopResponse.shop_phone || ''),
        shop_address: String(shopResponse.shop_address || '')
      };
    } catch {
      /* بيانات المحل مش حرجة — الكشف بيطبع من غيرها */
    }

    if (!mountedContainer || requestController.signal.aborted) return;

    render();
  } catch (error) {
    if (error.name === 'AbortError') return;

    console.error('Misk customers:', error);

    container.innerHTML = `
      <div class="customers-error" role="alert">
        تعذّر تحميل العملاء.
        <span>${escapeHtml(error.message)}</span>
      </div>
    `;
  }
}

export function unmount() {
  requestController?.abort();
  requestController = null;

  if (mountedContainer) {
    mountedContainer.removeEventListener('click', handleClick);
    mountedContainer.removeEventListener('input', handleInput);
    mountedContainer.removeEventListener('change', handleChange);
    mountedContainer.removeEventListener('submit', handleSubmit);
  }

  mountedContainer = null;
  customers = [];
  currency = '';
  totalOutstanding = 0;
  detail = null;
  formOpen = false;
  editingId = null;
  form = { name: '', phone: '', note: '', address: '' };
  payForm = {
    saleId: '',
    amount: '',
    method: 'cash',
    note: ''
  };
  search = '';
  message = '';
  busy = false;
}
