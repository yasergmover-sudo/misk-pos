'use strict';

import { parseNum } from '../js/number-input.js';
import { headline, quantity as quantityText, digits } from '../js/money.js';

let mountedContainer = null;
let requestController = null;
let suppliers = [];
let currency = '';
let canEdit = false;

let showSupplierForm = false;
let editingId = null;
let statementId = null;
let statement = null;
let showPayForm = false;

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
  return headline(value);
}

function quantity(value) {
  return quantityText(value);
}

function dateLabel(value) {
  try {
    return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    }).format(new Date(value));
  } catch {
    return '';
  }
}

const METHOD_LABELS = {
  cash: 'كاش',
  transfer: 'تحويل'
};

function setMessage(container, text, kind) {
  const box = container.querySelector('[data-suppliers-message]');
  if (!box) return;
  box.textContent = text || '';
  box.dataset.kind = kind || '';
}

function supplierActionsMarkup(item) {
  return `
    <button type="button" class="purchases-action purchases-action-ghost" data-statement="${item.id}">كشف حساب</button>
    ${canEdit ? `<button type="button" class="purchases-action purchases-action-ghost" data-edit="${item.id}">تعديل</button>` : ''}
    ${canEdit && Number(item.purchases_count) === 0 ? `<button type="button" class="purchases-action purchases-action-ghost" data-delete="${item.id}">حذف</button>` : ''}
  `;
}

/* على الموبايل الجدول بيتحول لكروت — الكروت بتتبني كماركب لوحده عشان CSS الجدول ما يتداخلش */
function renderSuppliersCards() {
  return `
    <div class="sup-cards">
      ${suppliers.map(item => `
        <article class="sup-card">
          <h3 class="sup-card-name">${escapeHtml(item.name)}</h3>
          <p class="sup-card-row"><span>التليفون</span><b><bdi dir="ltr">${escapeHtml(item.phone || '—')}</bdi></b></p>
          <p class="sup-card-row"><span>الرصيد</span><b class="num"><bdi dir="ltr">${money(item.balance)}</bdi> ${escapeHtml(currency)}</b></p>
          <p class="sup-card-row"><span>آخر توريد</span><b>${item.last_purchase_date ? dateLabel(item.last_purchase_date) : '—'}</b></p>
          <div class="sup-card-actions">${supplierActionsMarkup(item)}</div>
        </article>
      `).join('')}
    </div>
  `;
}

function renderSuppliersList() {
  if (!suppliers.length) {
    return '<p class="purchases-hint">مفيش موردين مسجلين.</p>';
  }

  if (window.matchMedia('(max-width: 700px)').matches) {
    return renderSuppliersCards();
  }

  return `
    <table class="purchases-items suppliers-table">
      <thead>
        <tr>
          <th>الاسم</th>
          <th>التليفون</th>
          <th>الرصيد</th>
          <th>آخر توريد</th>
          <th>إجراءات</th>
        </tr>
      </thead>
      <tbody>
        ${suppliers
          .map(item => `
            <tr>
              <td class="sup-name" data-label="الاسم">${escapeHtml(item.name)}</td>
              <td data-label="التليفون"><bdi dir="ltr">${escapeHtml(item.phone || '—')}</bdi></td>
              <td class="num" data-label="الرصيد"><bdi dir="ltr">${money(item.balance)}</bdi> ${escapeHtml(currency)}</td>
              <td data-label="آخر توريد">${item.last_purchase_date ? dateLabel(item.last_purchase_date) : '—'}</td>
              <td class="sup-actions" data-label="إجراءات">
                <button type="button" class="purchases-action purchases-action-ghost" data-statement="${item.id}">كشف حساب</button>
                ${canEdit ? `<button type="button" class="purchases-action purchases-action-ghost" data-edit="${item.id}">تعديل</button>` : ''}
                ${canEdit && Number(item.purchases_count) === 0 ? `<button type="button" class="purchases-action purchases-action-ghost" data-delete="${item.id}">حذف</button>` : ''}
              </td>
            </tr>
          `)
          .join('')}
      </tbody>
    </table>
  `;
}

function renderSupplierForm() {
  const editing = editingId ? suppliers.find(item => Number(item.id) === Number(editingId)) : null;

  return `
    <div class="purchases-supplier-form">
      <input type="text" data-supplier-name placeholder="اسم المورد" value="${editing ? escapeHtml(editing.name) : ''}">
      <input type="text" data-supplier-phone placeholder="التليفون (اختياري)" value="${editing ? escapeHtml(editing.phone || '') : ''}">
      <input type="text" data-supplier-note placeholder="ملاحظة (اختياري)" value="${editing ? escapeHtml(editing.note || '') : ''}">
      <button type="button" class="purchases-action" data-save-supplier>${editing ? 'حفظ التعديل' : 'حفظ المورد'}</button>
      ${editing ? '<button type="button" class="purchases-action purchases-action-ghost" data-cancel-edit>إلغاء</button>' : ''}
    </div>
  `;
}

function renderStatement() {
  if (!statementId || !statement) return '';

  const { supplier, purchases, payments } = statement;

  const purchaseRows = purchases.length
    ? purchases
        .map(item => `
          <tr>
            <td>${dateLabel(item.purchase_date)}</td>
            <td>${escapeHtml(item.number)}</td>
            <td class="num"><bdi dir="ltr">${money(item.total)}</bdi></td>
            <td class="num"><bdi dir="ltr">${money(item.paid)}</bdi></td>
            <td class="num"><bdi dir="ltr">${money(item.remaining)}</bdi></td>
          </tr>
        `)
        .join('')
    : '<tr><td colspan="5">مفيش مشتريات.</td></tr>';

  const paymentRows = payments.length
    ? payments
        .map(item => `
          <tr>
            <td>${dateLabel(item.created_at)}</td>
            <td><bdi dir="ltr">${money(item.amount)}</bdi></td>
            <td>${METHOD_LABELS[item.method] || item.method}</td>
            <td>${escapeHtml(item.note || '—')}</td>
          </tr>
        `)
        .join('')
    : '<tr><td colspan="4">مفيش مدفوعات.</td></tr>';

  return `
    <section class="purchases-panel">
      <h2>كشف حساب: ${escapeHtml(supplier.name)}</h2>

      <h3>المشتريات</h3>
      <table class="purchases-items">
        <thead>
          <tr>
            <th>التاريخ</th>
            <th>الفاتورة</th>
            <th>الإجمالي</th>
            <th>المدفوع</th>
            <th>الباقي</th>
          </tr>
        </thead>
        <tbody>${purchaseRows}</tbody>
      </table>

      <h3>المدفوعات</h3>
      <table class="purchases-items">
        <thead>
          <tr>
            <th>التاريخ</th>
            <th>المبلغ</th>
            <th>الطريقة</th>
            <th>ملاحظة</th>
          </tr>
        </thead>
        <tbody>${paymentRows}</tbody>
      </table>

      ${canEdit ? `
        <div class="purchases-row">
          ${showPayForm ? `
            <div class="purchases-supplier-form">
              <input type="text" inputmode="decimal" data-pay-amount placeholder="المبلغ">
              <select data-pay-method>
                <option value="cash">كاش</option>
                <option value="transfer">تحويل</option>
              </select>
              <input type="text" data-pay-note placeholder="ملاحظة (اختياري)">
              <button type="button" class="purchases-action" data-save-pay>حفظ الدفعة</button>
              <button type="button" class="purchases-action purchases-action-ghost" data-cancel-pay>إلغاء</button>
            </div>
          ` : `
            <button type="button" class="purchases-action" data-new-pay>استلام مبلغ</button>
          `}
        </div>
      ` : ''}

      <p class="purchases-total">الرصيد الجاري: <strong><bdi dir="ltr">${money(supplier.balance)}</bdi></strong> ${escapeHtml(currency)}</p>
    </section>
  `;
}

function render(container) {
  container.innerHTML = `
    <section class="purchases-page" aria-labelledby="suppliers-title">
      <header class="page-heading">
        <div>
          <h1 id="suppliers-title">الموردون</h1>
        </div>
      </header>

      <section class="purchases-panel">
        <div class="purchases-row">
          <h2>قائمة الموردين</h2>
          ${canEdit ? '<button type="button" class="purchases-action" data-new-supplier>+ مورد جديد</button>' : ''}
        </div>

        ${showSupplierForm ? renderSupplierForm() : ''}

        <p class="purchases-message" data-suppliers-message role="status" aria-live="polite"></p>

        <div data-suppliers-list>${renderSuppliersList()}</div>
      </section>

      <div data-supplier-statement>${renderStatement()}</div>
    </section>
  `;
}

async function loadStatement(container, supplierId) {
  try {
    const response = await fetch(`/api/suppliers/${supplierId}`, {
      credentials: 'same-origin'
    });
    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        body?.error === 'forbidden' ? 'الدفع للمدير بس.'
          : body?.error === 'invalid_amount' ? 'المبلغ غير صالح.'
            : body?.error === 'invalid_method' ? 'طريقة الدفع غير صالحة.'
              : body?.error === 'shift_required' ? 'افتح وردية الأول عشان تدفع كاش.'
                : body?.error === 'not_found' ? 'المورد مش موجود.'
                  : `حصل خطأ (${response.status})`
      );
    }

    statementId = supplierId;
    statement = body;
    render(container);
  } catch (error) {
    setMessage(container, error.message, 'error');
  }
}

async function saveSupplier(container) {
  const name = container.querySelector('[data-supplier-name]')?.value.trim() || '';
  const phone = container.querySelector('[data-supplier-phone]')?.value.trim() || '';
  const note = container.querySelector('[data-supplier-note]')?.value.trim() || '';

  if (!name) {
    setMessage(container, 'اكتب اسم المورد.', 'error');
    return;
  }

  const payload = { name, phone, note };
  const url = editingId ? `/api/suppliers/${editingId}` : '/api/suppliers';
  const method = editingId ? 'PUT' : 'POST';

  try {
    const response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        body?.error === 'forbidden' ? 'التعديل للمدير بس.'
          : body?.error === 'invalid_name' ? 'اسم المورد غير صالح.'
            : body?.error === 'not_found' ? 'المورد مش موجود.'
              : `حصل خطأ (${response.status})`
      );
    }

    showSupplierForm = false;
    editingId = null;
    await mount(container);
    setMessage(container, 'تم حفظ المورد.', 'success');
  } catch (error) {
    setMessage(container, error.message, 'error');
  }
}

async function deleteSupplier(container, supplierId) {
  if (!window.confirm('تحذف المورد ده؟')) return;

  try {
    const response = await fetch(`/api/suppliers/${supplierId}`, {
      method: 'DELETE',
      credentials: 'same-origin'
    });
    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        body?.error === 'supplier_in_use' ? 'مش ممكن الحذف — عليه مشتريات.'
          : body?.error === 'forbidden' ? 'الحذف للمدير بس.'
            : `حصل خطأ (${response.status})`
      );
    }

    if (Number(statementId) === Number(supplierId)) {
      statementId = null;
      statement = null;
    }

    await mount(container);
    setMessage(container, 'تم حذف المورد.', 'success');
  } catch (error) {
    setMessage(container, error.message, 'error');
  }
}

async function savePayment(container) {
  const amount = parseNum(container.querySelector('[data-pay-amount]')?.value || '');
  const method = container.querySelector('[data-pay-method]')?.value || 'cash';
  const note = container.querySelector('[data-pay-note]')?.value.trim() || '';

  if (!(amount > 0)) {
    setMessage(container, 'المبلغ لازم يكون أكبر من صفر.', 'error');
    return;
  }

  try {
    const response = await fetch(`/api/suppliers/${statementId}/pay`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount, method, note })
    });
    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        body?.error === 'forbidden' ? 'الدفع للمدير بس.'
          : body?.error === 'invalid_amount' ? 'المبلغ غير صالح.'
            : body?.error === 'invalid_method' ? 'طريقة الدفع غير صالحة.'
              : body?.error === 'shift_required' ? 'افتح وردية الأول عشان تدفع كاش.'
                : body?.error === 'not_found' ? 'المورد مش موجود.'
                  : `حصل خطأ (${response.status})`
      );
    }

    showPayForm = false;
    await loadStatement(container, statementId);
    await mount(container);
    setMessage(container, 'تم تسجيل الدفعة.', 'success');
  } catch (error) {
    setMessage(container, error.message, 'error');
  }
}

export async function mount(container) {
  mountedContainer = container;

  if (requestController) requestController.abort();

  const controller = new AbortController();
  requestController = controller;

  container.innerHTML = `
    <div class="page-loading" role="status" aria-live="polite">جاري تحميل الموردين...</div>
  `;

  try {
    const response = await fetch('/api/suppliers', {
      credentials: 'same-origin',
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error('تعذّر تحميل الموردين.');
    }

    const body = await response.json();

    suppliers = Array.isArray(body.suppliers) ? body.suppliers : [];
    currency = body.currency || '';
    canEdit = body.can_edit === true;

    render(container);

    if (container.dataset.suppliersBound !== 'true') {
      container.dataset.suppliersBound = 'true';

      container.addEventListener('input', event => {
        const input = event.target.closest('input[inputmode="decimal"]');
        if (!input) return;
        const digitsOnly = digits(input.value.replace(/[^\d٠-٩.٫]/g, ''));
        if (digitsOnly !== input.value) input.value = digitsOnly;
      });

      container.addEventListener('click', event => {
        if (event.target.closest('[data-new-supplier]')) {
          showSupplierForm = true;
          editingId = null;
          render(container);
          return;
        }

        if (event.target.closest('[data-cancel-edit]')) {
          showSupplierForm = false;
          editingId = null;
          render(container);
          return;
        }

        if (event.target.closest('[data-save-supplier]')) {
          saveSupplier(container);
          return;
        }

        const editButton = event.target.closest('[data-edit]');
        if (editButton) {
          editingId = Number(editButton.dataset.edit);
          showSupplierForm = true;
          render(container);
          return;
        }

        const deleteButton = event.target.closest('[data-delete]');
        if (deleteButton) {
          deleteSupplier(container, Number(deleteButton.dataset.delete));
          return;
        }

        const statementButton = event.target.closest('[data-statement]');
        if (statementButton) {
          loadStatement(container, Number(statementButton.dataset.statement));
          return;
        }

        if (event.target.closest('[data-new-pay]')) {
          showPayForm = true;
          render(container);
          return;
        }

        if (event.target.closest('[data-cancel-pay]')) {
          showPayForm = false;
          render(container);
          return;
        }

        if (event.target.closest('[data-save-pay]')) {
          savePayment(container);
        }
      });
    }
  } catch (error) {
    if (error.name === 'AbortError') return;

    console.error('Misk suppliers:', error);

    if (mountedContainer === container) {
      container.innerHTML = `
        <div class="purchases-error" role="alert">
          تعذّر تحميل الموردين.
          <span>${escapeHtml(error.message)}</span>
        </div>
      `;
    }
  }
}

export function unmount() {
  requestController?.abort();
  requestController = null;
  mountedContainer = null;
  suppliers = [];
  statementId = null;
  statement = null;
  showSupplierForm = false;
  showPayForm = false;
  editingId = null;
}
