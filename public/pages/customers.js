'use strict';

import { toArabicDigits, parseNum } from '../js/number-input.js';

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
let payForm = { saleId: '', amount: '', method: 'cash', note: '' };
let message = '';
let messageType = 'error';
let busy = false;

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
  const rounded = Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  return toArabicDigits(rounded.toFixed(2).replace(/\.00$/, ''));
}

function moneyText(value) {
  return `${money(value)} ${escapeHtml(currency)}`;
}

function dateLabel(value) {
  if (!value) return '';

  try {
    return new Intl.DateTimeFormat('ar-EG', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    }).format(new Date(value));
  } catch {
    return '';
  }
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

const ERROR_LABELS = {
  invalid_name: 'اكتب اسم العميل.',
  invalid_amount: 'المبلغ غير صحيح. اكتب مبلغ أكبر من صفر وأقل من أو يساوي الباقي.',
  nothing_due: 'الفاتورة دي مسددة بالكامل.',
  customer_in_use: 'مش ممكن تحذف عميل عليه فواتير. امسح الفواتير الأول أو سيب العميل.',
  no_customer: 'الفاتورة دي مش مربوطة بعميل.',
  not_found: 'العميل أو الفاتورة مش موجودة.'
};

async function load() {
  const data = await api('/api/customers');

  customers = Array.isArray(data.customers) ? data.customers : [];
  currency = data.currency || '';
  totalOutstanding = Number(data.total_outstanding) || 0;
}

async function loadDetail(id) {
  detail = await api(`/api/customers/${id}`);
  payForm = { saleId: '', amount: '', method: 'cash', note: '' };
}

function renderCustomerRow(customer) {
  const balance = Number(customer.balance) || 0;

  return `
    <article class="customers-item${balance > 0 ? ' is-debtor' : ''}">
      <div class="customers-item-main">
        <strong>${escapeHtml(customer.name)}</strong>
        <span class="customers-item-meta">
          ${customer.phone ? escapeHtml(customer.phone) : 'بدون تليفون'}
          · ${toArabicDigits(String(customer.sales_count || 0))} فاتورة
        </span>
      </div>
      <div class="customers-item-balance">
        <span>عليه</span>
        <strong class="${balance > 0 ? 'negative' : ''}">${moneyText(balance)}</strong>
      </div>
      <div class="customers-item-actions">
        <button type="button" class="customers-btn" data-detail="${customer.id}">كشف الحساب</button>
        <button type="button" class="customers-btn customers-btn-ghost" data-edit="${customer.id}">تعديل</button>
        <button type="button" class="customers-btn customers-btn-danger" data-delete="${customer.id}">حذف</button>
      </div>
    </article>
  `;
}

function renderDetail() {
  if (!detail) return '';

  const customer = detail.customer || {};
  const totals = detail.totals || {};
  const sales = Array.isArray(detail.sales) ? detail.sales : [];
  const payments = Array.isArray(detail.payments) ? detail.payments : [];
  const openSales = sales.filter(sale => Number(sale.remaining) > 0);

  return `
    <section class="customers-panel customers-detail">
      <header class="customers-detail-head">
        <div>
          <h2>كشف حساب: ${escapeHtml(customer.name)}</h2>
          <p>
            ${customer.phone ? escapeHtml(customer.phone) : 'بدون تليفون'}
            · إجمالي المبيعات ${moneyText(totals.sales_total)}
          </p>
        </div>
        <div class="customers-detail-balance">
          <span>الباقي عليه</span>
          <strong class="${Number(totals.outstanding) > 0 ? 'negative' : ''}">${moneyText(totals.outstanding)}</strong>
        </div>
        <button type="button" class="customers-btn customers-btn-ghost" data-close-detail>إغلاق</button>
      </header>

      ${openSales.length ? `
        <form class="customers-pay-form" data-pay-form>
          <h3>تسجيل دفعة</h3>
          <div class="customers-row">
            <label class="customers-field">
              <span>الفاتورة</span>
              <select data-pay-field="sale">
                ${openSales.map(sale => `<option value="${escapeHtml(sale.id)}" ${payForm.saleId === sale.id ? 'selected' : ''}>
                  ${dateLabel(sale.at)} — باقي ${money(sale.remaining)} ${escapeHtml(currency)}
                </option>`).join('')}
              </select>
            </label>
            <label class="customers-field customers-field-small">
              <span>المبلغ</span>
              <input type="text" inputmode="decimal" dir="ltr" data-pay-field="amount"
                value="${escapeHtml(payForm.amount)}" placeholder="0">
            </label>
            <label class="customers-field customers-field-small">
              <span>الطريقة</span>
              <select data-pay-field="method">
                <option value="cash" ${payForm.method === 'cash' ? 'selected' : ''}>كاش</option>
                <option value="transfer" ${payForm.method === 'transfer' ? 'selected' : ''}>تحويل</option>
              </select>
            </label>
            <button type="submit" class="customers-btn customers-btn-primary" ${busy ? 'disabled' : ''}>حفظ الدفعة</button>
          </div>
        </form>
      ` : '<p class="customers-note">مفيش مبالغ متبقية على العميل.</p>'}

      <div class="customers-detail-grid">
        <div>
          <h3>الفواتير</h3>
          ${sales.length ? `
            <table class="customers-table">
              <thead>
                <tr><th>التاريخ</th><th>الإجمالي</th><th>مدفوع</th><th>الباقي</th></tr>
              </thead>
              <tbody>
                ${sales.map(sale => `
                  <tr>
                    <td>${dateLabel(sale.at)}</td>
                    <td>${money(sale.total)}</td>
                    <td>${money(sale.paid)}</td>
                    <td class="${Number(sale.remaining) > 0 ? 'negative' : ''}">${money(sale.remaining)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          ` : '<p class="customers-note">مفيش فواتير.</p>'}
        </div>
        <div>
          <h3>التحصيلات</h3>
          ${payments.length ? `
            <table class="customers-table">
              <thead>
                <tr><th>التاريخ</th><th>المبلغ</th><th>الطريقة</th></tr>
              </thead>
              <tbody>
                ${payments.map(payment => `
                  <tr>
                    <td>${dateLabel(payment.at)}</td>
                    <td>${money(payment.amount)}</td>
                    <td>${payment.method === 'transfer' ? 'تحويل' : 'كاش'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          ` : '<p class="customers-note">مفيش دفعات.</p>'}
        </div>
      </div>
    </section>
  `;
}

function render() {
  if (!mountedContainer) return;

  const list = filtered();

  mountedContainer.innerHTML = `
    <section class="customers-page" dir="rtl">
      <header class="customers-header">
        <div>
          <h1>العملاء</h1>
          <p>${toArabicDigits(String(customers.length))} عميل · إجمالي الآجل ${moneyText(totalOutstanding)}</p>
        </div>
        <button type="button" class="customers-btn customers-btn-primary" data-new>
          ${formOpen && !editingId ? 'إغلاق' : 'عميل جديد'}
        </button>
      </header>

      ${formOpen ? `
        <form class="customers-panel" data-customer-form>
          <h2>${editingId ? 'تعديل عميل' : 'عميل جديد'}</h2>
          <div class="customers-row">
            <label class="customers-field">
              <span>الاسم</span>
              <input type="text" data-form-field="name" value="${escapeHtml(form.name)}" required>
            </label>
            <label class="customers-field">
              <span>التليفون</span>
              <input type="tel" dir="ltr" data-form-field="phone" value="${escapeHtml(form.phone)}">
            </label>
            <label class="customers-field">
              <span>ملاحظة</span>
              <input type="text" data-form-field="note" value="${escapeHtml(form.note)}">
            </label>
            <button type="submit" class="customers-btn customers-btn-primary" ${busy ? 'disabled' : ''}>حفظ</button>
          </div>
        </form>
      ` : ''}

      ${message ? `<div class="customers-message ${messageType}" role="alert">${escapeHtml(message)}</div>` : ''}

      ${renderDetail()}

      <section class="customers-panel">
        <input type="search" class="customers-search" data-search
          value="${escapeHtml(search)}" placeholder="ابحث بالاسم أو التليفون">
        <div class="customers-list">
          ${list.length
            ? list.map(renderCustomerRow).join('')
            : '<p class="customers-note">مفيش عملاء. اضغط «عميل جديد».</p>'}
        </div>
      </section>
    </section>
  `;
}

function setMessage(text, type = 'error') {
  message = text;
  messageType = type;
}

async function saveCustomer(container) {
  const name = form.name.trim();

  if (!name) {
    setMessage(ERROR_LABELS.invalid_name);
    render();
    return;
  }

  busy = true;
  render();

  try {
    const path = editingId ? `/api/customers/${editingId}` : '/api/customers';
    const method = editingId ? 'PUT' : 'POST';

    await api(path, {
      method,
      body: JSON.stringify({
        name,
        phone: form.phone.trim(),
        note: form.note.trim()
      })
    });

    const edited = editingId;
    editingId = null;
    formOpen = false;
    form = { name: '', phone: '', note: '' };
    setMessage(edited ? 'تم تعديل العميل.' : 'تم إضافة العميل.', 'success');

    await load();

    if (edited && detail?.customer?.id === edited) {
      await loadDetail(edited);
    }
  } catch (error) {
    setMessage(ERROR_LABELS[error.code] || `تعذّر الحفظ: ${error.message}`);
  } finally {
    busy = false;
    render();
  }
}

async function removeCustomer(id) {
  if (!window.confirm('متأكد إنك عايز تحذف العميل؟')) return;

  busy = true;
  render();

  try {
    await api(`/api/customers/${id}`, { method: 'DELETE' });

    if (detail?.customer?.id === id) detail = null;

    setMessage('تم حذف العميل.', 'success');
    await load();
  } catch (error) {
    setMessage(ERROR_LABELS[error.code] || `تعذّر الحذف: ${error.message}`);
  } finally {
    busy = false;
    render();
  }
}

async function submitPayment() {
  const saleId = payForm.saleId || detail?.sales?.find(sale => Number(sale.remaining) > 0)?.id;
  const amount = Math.round((parseNum(payForm.amount) + Number.EPSILON) * 100) / 100;

  if (!saleId) {
    setMessage('اختر الفاتورة.');
    render();
    return;
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    setMessage(ERROR_LABELS.invalid_amount);
    render();
    return;
  }

  busy = true;
  render();

  try {
    const result = await api(`/api/sales/${saleId}/pay`, {
      method: 'POST',
      body: JSON.stringify({
        amount,
        method: payForm.method,
        note: payForm.note
      })
    });

    const customerId = detail?.customer?.id;

    setMessage(
      `تم تسجيل دفعة ${money(amount)} ${currency}. الباقي على العميل ${money(result.customer?.balance)} ${currency}.`,
      'success'
    );

    await load();

    if (customerId) await loadDetail(customerId);
  } catch (error) {
    setMessage(ERROR_LABELS[error.code] || `تعذّر تسجيل الدفعة: ${error.message}`);
  } finally {
    busy = false;
    render();
  }
}

export async function mount(container) {
  mountedContainer = container;
  requestController = new AbortController();
  search = '';
  formOpen = false;
  editingId = null;
  detail = null;
  message = '';

  container.innerHTML = '<div class="customers-loading">جارٍ التحميل...</div>';

  try {
    await load();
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
    return;
  }

  container.addEventListener('click', async event => {
    if (event.target.closest('[data-new]')) {
      formOpen = !formOpen || Boolean(editingId);
      editingId = null;
      form = { name: '', phone: '', note: '' };
      message = '';
      render();
      return;
    }

    const editButton = event.target.closest('[data-edit]');

    if (editButton) {
      const customer = customers.find(
        item => String(item.id) === editButton.dataset.edit
      );

      if (customer) {
        editingId = customer.id;
        formOpen = true;
        form = {
          name: customer.name || '',
          phone: customer.phone || '',
          note: customer.note || ''
        };
        message = '';
        render();
      }
      return;
    }

    const deleteButton = event.target.closest('[data-delete]');

    if (deleteButton) {
      await removeCustomer(Number(deleteButton.dataset.delete));
      return;
    }

    const detailButton = event.target.closest('[data-detail]');

    if (detailButton) {
      busy = true;
      render();

      try {
        await loadDetail(Number(detailButton.dataset.detail));
        message = '';
      } catch (error) {
        setMessage(ERROR_LABELS[error.code] || `تعذّر تحميل الكشف: ${error.message}`);
      } finally {
        busy = false;
        render();
      }
      return;
    }

    if (event.target.closest('[data-close-detail]')) {
      detail = null;
      render();
    }
  });

  container.addEventListener('input', event => {
    if (event.target.matches('[data-search]')) {
      search = event.target.value;
      render();
      const input = container.querySelector('[data-search]');

      if (input) {
        input.focus();
        input.setSelectionRange(search.length, search.length);
      }
      return;
    }

    const field = event.target.dataset.formField;

    if (field) {
      form[field] = event.target.value;
      return;
    }

    const payField = event.target.dataset.payField;

    if (payField) {
      payForm[payField] = event.target.value;
    }
  });

  container.addEventListener('change', event => {
    const payField = event.target.dataset.payField;

    if (payField) {
      payForm[payField] = event.target.value;
    }
  });

  container.addEventListener('submit', async event => {
    event.preventDefault();

    if (event.target.matches('[data-customer-form]')) {
      await saveCustomer(container);
      return;
    }

    if (event.target.matches('[data-pay-form]')) {
      await submitPayment();
    }
  });
}

export function unmount() {
  requestController?.abort();
  requestController = null;
  mountedContainer = null;
  customers = [];
  detail = null;
  formOpen = false;
  editingId = null;
  message = '';
  busy = false;
}
