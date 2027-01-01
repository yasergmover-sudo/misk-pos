'use strict';

import { parseNum } from '../js/number-input.js';
import { headline, quantity as quantityText, digits } from '../js/money.js';
import { navigate } from '../js/router.js';

let mountedContainer = null;
let requestController = null;
let suppliers = [];
let currency = '';
let canEdit = false;
let totals = { count: 0, outstanding: 0, top_balance: 0, with_balance: 0 };

let search = '';
let showSupplierForm = false;
let editingId = null;
let statementId = null;
let statement = null;
let statementFrom = '';
let statementTo = '';
let shopInfo = { shop_name: '', shop_phone: '', shop_address: '' };
let showPayForm = false;
let pendingDeleteId = null;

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

function visibleSuppliers() {
  const term = String(search || '').trim().toLowerCase();

  if (!term) return suppliers;

  return suppliers.filter(item =>
    String(item.name || '').toLowerCase().includes(term) ||
    String(item.phone || '').replace(/\s/g, '').includes(term.replace(/\s/g, ''))
  );
}

function supplierActionsMarkup(item) {
  return `
    <button type="button" class="purchases-action purchases-action-ghost" data-statement="${item.id}">كشف حساب</button>
    ${canEdit ? `<button type="button" class="purchases-action purchases-action-ghost" data-edit="${item.id}">تعديل</button>` : ''}
    ${canEdit && Number(item.purchases_count) === 0 ? `<button type="button" class="purchases-action purchases-action-ghost" data-delete="${item.id}">حذف</button>` : ''}
  `;
}

function renderSummaryCards() {
  return `
    <div class="sup-summary">
      <article class="sup-summary-card">
        <span>إجمالي المستحق للموردين</span>
        <strong><bdi dir="ltr">${money(totals.outstanding)}</bdi> ${escapeHtml(currency)}</strong>
        <small>${digits(String(totals.with_balance || 0))} مورد عليهم رصيد</small>
      </article>

      <article class="sup-summary-card">
        <span>عدد الموردين</span>
        <strong>${digits(String(totals.count || 0))}</strong>
        <small>${digits(String(visibleSuppliers().length))} ظاهر في البحث</small>
      </article>

      <article class="sup-summary-card">
        <span>أكبر رصيد</span>
        <strong><bdi dir="ltr">${money(totals.top_balance)}</bdi> ${escapeHtml(currency)}</strong>
        <small>أعلى مورد مستحق</small>
      </article>
    </div>
  `;
}

function renderSuppliersCards(list) {
  return `
    <div class="sup-cards">
      ${list.map(item => `
        <article class="sup-card">
          <h2 class="sup-card-name">${escapeHtml(item.name)}</h2>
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
  const list = visibleSuppliers();

  if (!suppliers.length) {
    return '<p class="purchases-hint">مفيش موردين مسجلين.</p>';
  }

  if (!list.length) {
    return '<p class="purchases-hint">مفيش مورد بالاسم أو الرقم ده.</p>';
  }

  if (window.matchMedia('(max-width: 700px)').matches) {
    return renderSuppliersCards(list);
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
        ${list
          .map(item => `
            <tr>
              <td class="sup-name" data-label="الاسم">${escapeHtml(item.name)}</td>
              <td data-label="التليفون"><bdi dir="ltr">${escapeHtml(item.phone || '—')}</bdi></td>
              <td class="num" data-label="الرصيد"><bdi dir="ltr">${money(item.balance)}</bdi> ${escapeHtml(currency)}</td>
              <td data-label="آخر توريد">${item.last_purchase_date ? dateLabel(item.last_purchase_date) : '—'}</td>
              <td class="sup-actions" data-label="إجراءات">
                ${supplierActionsMarkup(item)}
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
      <input type="text" data-supplier-phone placeholder="التليفون (اختياري)" dir="ltr" value="${editing ? escapeHtml(editing.phone || '') : ''}">
      <input type="text" data-supplier-note placeholder="ملاحظة (اختياري)" value="${editing ? escapeHtml(editing.note || '') : ''}">
      <button type="button" class="purchases-action" data-save-supplier>${editing ? 'حفظ التعديل' : 'حفظ المورد'}</button>
      ${editing ? '<button type="button" class="purchases-action purchases-action-ghost" data-cancel-edit>إلغاء</button>' : ''}
    </div>
  `;
}

function renderLedgerTable() {
  const ledger = Array.isArray(statement?.ledger) ? statement.ledger : [];

  if (!ledger.length) {
    return '<tr><td colspan="6">مفيش حركات في الفترة دي.</td></tr>';
  }

  return ledger.map(row => `
    <tr class="${row.kind === 'opening' ? 'sup-ledger-opening' : ''}">
      <td>${row.at ? dateLabel(row.at) : '—'}</td>
      <td>${row.kind === 'purchase' ? 'فاتورة شراء' : row.kind === 'opening' ? 'رصيد افتتاحي' : 'دفعة'}</td>
      <td><bdi dir="ltr">${escapeHtml(row.ref || '—')}</bdi></td>
      <td class="num"><bdi dir="ltr">${row.debit ? money(row.debit) : '—'}</bdi></td>
      <td class="num"><bdi dir="ltr">${row.credit ? money(row.credit) : '—'}</bdi></td>
      <td class="num"><bdi dir="ltr">${money(row.balance)}</bdi></td>
    </tr>
  `).join('');
}

function renderStatement() {
  if (!statementId || !statement) return '';

  const { supplier, purchases, payments } = statement;

  const purchaseRows = purchases.length
    ? purchases
        .map(item => `
          <tr>
            <td>${dateLabel(item.purchase_date)}</td>
            <td><bdi dir="ltr">${escapeHtml(item.number)}</bdi></td>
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
            <td class="num"><bdi dir="ltr">${money(item.amount)}</bdi></td>
            <td>${METHOD_LABELS[item.method] || item.method}</td>
            <td>${escapeHtml(item.note || '—')}</td>
          </tr>
        `)
        .join('')
    : '<tr><td colspan="4">مفيش مدفوعات.</td></tr>';

  return `
    <section class="purchases-panel sup-statement statement-print" data-statement-panel>
      <header class="statement-print-header">
        <h2>${escapeHtml(shopInfo.shop_name || 'مسك للعطور')}</h2>
        <p class="statement-print-shop">
          ${[
            shopInfo.shop_phone ? `ت: <bdi dir="ltr">${escapeHtml(shopInfo.shop_phone)}</bdi>` : '',
            shopInfo.shop_address ? escapeHtml(shopInfo.shop_address) : ''
          ].filter(Boolean).join(' · ') || '—'}
        </p>
        <div class="statement-print-meta">
          <span>كشف حساب مورد</span>
          <span>المورد: <strong>${escapeHtml(supplier.name)}</strong></span>
          <span>الفترة: ${escapeHtml(statementFrom || 'من البداية')} — ${escapeHtml(statementTo || 'لليوم')}</span>
        </div>
      </header>

      <div class="sup-statement-head">
        <h2>كشف حساب: ${escapeHtml(supplier.name)}</h2>

        <div class="sup-statement-tools statement-print-tools">
          <label class="sup-date">
            <span>من</span>
            <input type="date" dir="ltr" data-statement-from value="${escapeHtml(statementFrom)}">
          </label>
          <label class="sup-date">
            <span>إلى</span>
            <input type="date" dir="ltr" data-statement-to value="${escapeHtml(statementTo)}">
          </label>
          <button type="button" class="purchases-action purchases-action-ghost" data-statement-reset>كل الفترة</button>
          <button type="button" class="purchases-action purchases-action-ghost" data-statement-print>طباعة</button>
          ${canEdit ? '<button type="button" class="purchases-action" data-new-purchase>+ مشتريات جديدة</button>' : ''}
        </div>
      </div>

      <h3>الحركة والرصيد الجاري</h3>
      <table class="purchases-items sup-ledger">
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
        <tbody>${renderLedgerTable()}</tbody>
      </table>

      <div class="no-print">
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
      </div>

      ${canEdit ? `
        <div class="purchases-row">
          ${showPayForm ? `
            <div class="purchases-supplier-form">
              <input type="text" inputmode="decimal" dir="ltr" data-pay-amount placeholder="المبلغ">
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

      <p class="purchases-total statement-print-footer">الرصيد الجاري: <strong><bdi dir="ltr">${money(supplier.balance)}</bdi></strong> ${escapeHtml(currency)}</p>
    </section>
  `;
}

function renderDeleteModal() {
  if (!pendingDeleteId) return '';

  const target = suppliers.find(item => String(item.id) === String(pendingDeleteId));

  return `
    <div class="sup-modal-backdrop" data-delete-backdrop>
      <div class="sup-modal" role="dialog" aria-modal="true" aria-labelledby="sup-delete-title">
        <h2 id="sup-delete-title">حذف المورد</h2>
        <p>متأكد إنك عايز تحذف «${escapeHtml(target?.name || '')}»؟ الحذف مش بيترجع.</p>
        <div class="sup-modal-actions">
          <button type="button" class="purchases-action purchases-action-danger" data-confirm-delete>حذف</button>
          <button type="button" class="purchases-action purchases-action-ghost" data-cancel-delete>إلغاء</button>
        </div>
      </div>
    </div>
  `;
}

function render(container) {
  container.innerHTML = `
    <section class="purchases-page" aria-labelledby="suppliers-title">
      <header class="page-heading">
        <div>
          <h1 id="suppliers-title">الموردون</h1>
        </div>
        ${canEdit ? '<button type="button" class="purchases-action" data-new-supplier>+ مورد جديد</button>' : ''}
      </header>

      ${renderSummaryCards()}

      <section class="purchases-panel">
        ${showSupplierForm ? renderSupplierForm() : ''}

        <div class="sup-toolbar">
          <input type="search" data-suppliers-search placeholder="ابحث بالاسم أو التليفون" value="${escapeHtml(search)}">
        </div>

        <p class="purchases-message" data-suppliers-message role="status" aria-live="polite"></p>

        <div data-suppliers-list>${renderSuppliersList()}</div>
      </section>

      <div data-supplier-statement>${renderStatement()}</div>
      ${renderDeleteModal()}
    </section>
  `;
}

async function loadStatement(container, supplierId) {
  try {
    const params = new URLSearchParams();

    if (statementFrom) params.set('from', statementFrom);
    if (statementTo) params.set('to', statementTo);

    const response = await fetch(`/api/suppliers/${supplierId}?${params.toString()}`, {
      credentials: 'same-origin'
    });
    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        body?.error === 'forbidden' ? 'كشف الحساب للمدير أو اللي معاه صلاحية الموردين.'
          : body?.error === 'not_found' ? 'المورد مش موجود.'
            : `حصل خطأ (${response.status})`
      );
    }

    statementId = supplierId;
    statement = body;
    statementFrom = body.from || statementFrom;
    statementTo = body.to || statementTo;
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
        body?.error === 'forbidden' ? 'التعديل للمدير أو اللي معاه صلاحية الموردين.'
          : body?.error === 'invalid_name' ? 'اسم المورد غير صالح.'
            : body?.error === 'invalid_phone' ? 'رقم التليفون لازم يكون أرقام من ٧ لـ١٥ رقم (مسموح + ومسافات).'
              : body?.error === 'duplicate_supplier' ? 'فيه مورد بنفس الاسم ونفس التليفون.'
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
  try {
    const response = await fetch(`/api/suppliers/${supplierId}`, {
      method: 'DELETE',
      credentials: 'same-origin'
    });
    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        body?.error === 'supplier_in_use' ? 'مش ممكن الحذف — عليه مشتريات.'
          : body?.error === 'forbidden' ? 'الحذف للمدير أو اللي معاه صلاحية الموردين.'
            : `حصل خطأ (${response.status})`
      );
    }

    pendingDeleteId = null;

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
        body?.error === 'forbidden' ? 'الدفع للمدير أو اللي معاه صلاحية الموردين.'
          : body?.error === 'invalid_amount' ? 'المبلغ غير صالح (أكبر من الرصيد أو صفر).'
            : body?.error === 'invalid_method' ? 'طريقة الدفع غير صالحة.'
              : body?.error === 'shift_required' ? 'افتح وردية الأول عشان تدفع كاش.'
                : body?.error === 'payment_failed' ? 'الدفعة ما اتسجلتش — مفيش أي تغيير اتعمل، حاول تاني.'
                  : body?.error === 'not_found' ? 'المورد مش موجود.'
                    : `حصل خطأ (${response.status})`
      );
    }

    showPayForm = false;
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
    totals = body.totals || { count: suppliers.length, outstanding: 0, top_balance: 0, with_balance: 0 };

    try {
      const shopResponse = await fetch('/api/shop-info', { credentials: 'same-origin' });

      if (shopResponse.ok) {
        const shopBody = await shopResponse.json();
        shopInfo = {
          shop_name: String(shopBody.shop_name || ''),
          shop_phone: String(shopBody.shop_phone || ''),
          shop_address: String(shopBody.shop_address || '')
        };
      }
    } catch {
      /* بيانات المحل مش حرجة — الكشف بيطبع من غيرها */
    }

    render(container);

    if (statementId && statement) {
      await loadStatement(container, statementId);
    }

    if (container.dataset.suppliersBound !== 'true') {
      container.dataset.suppliersBound = 'true';

      container.addEventListener('input', event => {
        const searchInput = event.target.closest('[data-suppliers-search]');

        if (searchInput) {
          search = searchInput.value;
          const listBox = container.querySelector('[data-suppliers-list]');
          if (listBox) listBox.innerHTML = renderSuppliersList();
          return;
        }

        const input = event.target.closest('input[inputmode="decimal"]');
        if (!input) return;
        const digitsOnly = digits(input.value.replace(/[^\d٠-٩.٫]/g, ''));
        if (digitsOnly !== input.value) input.value = digitsOnly;
      });

      container.addEventListener('change', event => {
        if (event.target.closest('[data-statement-from]') || event.target.closest('[data-statement-to]')) {
          statementFrom = container.querySelector('[data-statement-from]')?.value || '';
          statementTo = container.querySelector('[data-statement-to]')?.value || '';
          if (statementId) loadStatement(container, statementId);
        }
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
          pendingDeleteId = Number(deleteButton.dataset.delete);
          render(container);
          return;
        }

        if (event.target.closest('[data-cancel-delete]') || event.target.closest('[data-delete-backdrop]') === event.target) {
          pendingDeleteId = null;
          render(container);
          return;
        }

        if (event.target.closest('[data-confirm-delete]')) {
          deleteSupplier(container, pendingDeleteId);
          return;
        }

        const statementButton = event.target.closest('[data-statement]');
        if (statementButton) {
          loadStatement(container, Number(statementButton.dataset.statement));
          return;
        }

        if (event.target.closest('[data-statement-reset]')) {
          statementFrom = '';
          statementTo = '';
          if (statementId) loadStatement(container, statementId);
          return;
        }

        if (event.target.closest('[data-statement-print]')) {
          window.print();
          return;
        }

        if (event.target.closest('[data-new-purchase]')) {
          try {
            sessionStorage.setItem('misk:purchase-supplier', String(statementId));
          } catch {
            /* المتصفح ممكن يمنع التخزين */
          }
          navigate('purchases');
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
  pendingDeleteId = null;
  search = '';
  statementFrom = '';
  statementTo = '';
}
