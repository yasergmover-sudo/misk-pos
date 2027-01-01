'use strict';

import { parseNum } from '../js/number-input.js';
import { headline, quantity as quantityText, digits } from '../js/money.js';

let mountedContainer = null;
let requestController = null;
let suppliers = [];
let purchases = [];
let products = [];
let currency = '';
let draft = [];
let showSupplierForm = false;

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

const STATUS_LABELS = {
  open: 'مفتوحة',
  partial: 'استلام جزئي',
  received: 'مستلمة',
  canceled: 'ملغاة'
};

const PAYMENT_LABELS = {
  cash: 'كاش',
  credit: 'آجل',
  transfer: 'تحويل'
};

function draftTotal() {
  return draft.reduce((total, line) => total + line.qty * line.unit_cost, 0);
}

function preselectedSupplier() {
  try {
    const id = sessionStorage.getItem('misk:purchase-supplier') || '';
    sessionStorage.removeItem('misk:purchase-supplier');
    return id;
  } catch {
    return '';
  }
}

function renderSuppliersOptions() {
  if (!suppliers.length) {
    return '<option value="">مفيش موردين — ضيف مورد جديد</option>';
  }

  const preselected = preselectedSupplier();

  return `
    <option value="">اختر المورد</option>
    ${suppliers.map(item => `<option value="${item.id}" ${String(preselected) === String(item.id) ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}
  `;
}

function renderProductsOptions() {
  return `
    <option value="">اختر الصنف</option>
    ${products
      .map(item => `<option value="${item.id}">${escapeHtml(item.name)} (${escapeHtml(item.unit || '')})</option>`)
      .join('')}
  `;
}

function renderDraft() {
  if (!draft.length) {
    return '<p class="purchases-hint">لسه مفيش بنود. اختار صنف وكمية وتكلفة وأضفه.</p>';
  }

  return `
    <ul class="purchases-draft">
      ${draft
        .map((line, index) => `
          <li>
            <span>${escapeHtml(line.name)}</span>
            <span class="num">${quantity(line.qty)} × ${money(line.unit_cost)} = ${money(line.qty * line.unit_cost)}</span>
            <button type="button" class="purchases-remove" data-remove-line="${index}" aria-label="حذف البند">×</button>
          </li>
        `)
        .join('')}
    </ul>
  `;
}

function renderPurchases() {
  if (!purchases.length) {
    return '<p class="purchases-hint">مفيش فواتير شراء مسجلة.</p>';
  }

  return `
    <ul class="purchases-list">
      ${purchases
        .map(item => `
          <li class="purchases-card">
            <div class="purchases-card-head">
              <strong>${escapeHtml(item.number)}</strong>
              <span class="purchases-status" data-status="${item.status}">${STATUS_LABELS[item.status] || item.status}</span>
            </div>
            <p class="purchases-card-meta">
              ${escapeHtml(item.supplier_name || 'بدون مورد')} · ${dateLabel(item.purchase_date)} ·
              ${PAYMENT_LABELS[item.payment_method] || item.payment_method}
            </p>
            <p class="purchases-card-meta">
              الإجمالي ${money(item.total)} ${escapeHtml(currency)} · مدفوع ${money(item.paid)} · متبقي ${money(item.remaining)}
            </p>
            <table class="purchases-items">
              <tbody>
                ${item.items
                  .map(line => {
                    const remaining = Math.max(0, line.qty - line.received_qty);
                    return `
                      <tr>
                        <td>${escapeHtml(line.name)}</td>
                        <td class="num">${quantity(line.qty)}</td>
                        <td class="num">${quantity(line.received_qty)}</td>
                        <td class="num">${money(line.unit_cost)}</td>
                        <td>
                          ${remaining > 0 && item.status !== 'canceled'
                            ? `<input type="text" inputmode="decimal" class="purchases-qty" data-receive-qty="${line.id}" value="${quantity(remaining)}" aria-label="كمية الاستلام">`
                            : '<span class="purchases-done">تم</span>'}
                        </td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
            <div class="purchases-card-actions">
              ${item.status !== 'received' && item.status !== 'canceled'
                ? `<button type="button" class="purchases-action" data-receive="${item.id}">استلام</button>` : ''}
              ${item.status !== 'received' && item.status !== 'canceled'
                ? `<button type="button" class="purchases-action purchases-action-ghost" data-cancel="${item.id}">إلغاء الفاتورة</button>` : ''}
            </div>
          </li>
        `)
        .join('')}
    </ul>
  `;
}

function render(container) {
  container.innerHTML = `
    <section class="purchases-page" aria-labelledby="purchases-title">
      <header class="page-heading">
        <div>
          <h1 id="purchases-title">المشتريات</h1>
          <p>فواتير الشراء من الموردين، والاستلام الكامل أو الجزئي.</p>
        </div>
      </header>

      <section class="purchases-panel">
        <h2>فاتورة شراء جديدة</h2>

        <div class="purchases-row">
          <label class="purchases-field">
            <span>المورد</span>
            <select data-purchase-supplier>${renderSuppliersOptions()}</select>
          </label>
          <button type="button" class="purchases-action purchases-action-ghost" data-new-supplier>+ مورد جديد</button>
        </div>

        ${showSupplierForm ? `
          <div class="purchases-supplier-form">
            <input type="text" data-supplier-name placeholder="اسم المورد">
            <input type="text" data-supplier-phone placeholder="التليفون (اختياري)">
            <button type="button" class="purchases-action" data-save-supplier>حفظ المورد</button>
          </div>
        ` : ''}

        <div class="purchases-row purchases-line-form">
          <label class="purchases-field">
            <span>الصنف</span>
            <select data-line-product>${renderProductsOptions()}</select>
          </label>
          <label class="purchases-field purchases-field-small">
            <span>الكمية</span>
            <input type="text" inputmode="decimal" data-line-qty placeholder="0">
          </label>
          <label class="purchases-field purchases-field-small">
            <span>تكلفة الوحدة</span>
            <input type="text" inputmode="decimal" data-line-cost placeholder="0">
          </label>
          <button type="button" class="purchases-action" data-add-line>إضافة بند</button>
        </div>

        <div data-purchases-draft>${renderDraft()}</div>

        <div class="purchases-row">
          <label class="purchases-field purchases-field-small">
            <span>خصم</span>
            <input type="text" inputmode="decimal" data-purchase-discount placeholder="0">
          </label>
          <label class="purchases-field purchases-field-small">
            <span>المدفوع</span>
            <input type="text" inputmode="decimal" data-purchase-paid placeholder="الإجمالي">
          </label>
          <label class="purchases-field">
            <span>طريقة الدفع</span>
            <select data-purchase-payment>
              <option value="cash">كاش</option>
              <option value="credit">آجل</option>
              <option value="transfer">تحويل</option>
            </select>
          </label>
        </div>

        <div class="purchases-actions">
          <p class="purchases-total">الإجمالي: <strong data-purchase-total>${money(draftTotal())}</strong> ${escapeHtml(currency)}</p>
          <button type="button" class="purchases-submit" data-save-purchase>حفظ فاتورة الشراء</button>
        </div>

        <p class="purchases-message" data-purchases-message role="status" aria-live="polite"></p>
      </section>

      <section class="purchases-panel">
        <h2>آخر فواتير الشراء</h2>
        <div data-purchases-list>${renderPurchases()}</div>
      </section>
    </section>
  `;
}

function setMessage(container, text, kind) {
  const box = container.querySelector('[data-purchases-message]');
  if (!box) return;
  box.textContent = text || '';
  box.dataset.kind = kind || '';
}

function refreshTotals(container) {
  const box = container.querySelector('[data-purchase-total]');
  if (box) box.textContent = money(draftTotal());
  const draftBox = container.querySelector('[data-purchases-draft]');
  if (draftBox) draftBox.innerHTML = renderDraft();
}

async function saveSupplier(container) {
  const name = container.querySelector('[data-supplier-name]')?.value.trim() || '';
  const phone = container.querySelector('[data-supplier-phone]')?.value.trim() || '';

  if (!name) {
    setMessage(container, 'اكتب اسم المورد.', 'error');
    return;
  }

  try {
    const response = await fetch('/api/suppliers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, phone })
    });

    if (!response.ok) throw new Error(`حصل خطأ (${response.status})`);

    showSupplierForm = false;
    setMessage(container, 'تم حفظ المورد.', 'success');
    await mount(container);
  } catch (error) {
    setMessage(container, error.message, 'error');
  }
}

async function savePurchase(container) {
  if (!draft.length) {
    setMessage(container, 'ضيف بند واحد على الأقل.', 'error');
    return;
  }

  const supplierId = container.querySelector('[data-purchase-supplier]')?.value || '';
  const discount = parseNum(container.querySelector('[data-purchase-discount]')?.value || '');
  const paidRaw = container.querySelector('[data-purchase-paid]')?.value || '';
  const paymentMethod = container.querySelector('[data-purchase-payment]')?.value || 'cash';
  const subtotal = draftTotal();
  const total = Math.max(0, subtotal - discount);
  const paid = paidRaw.trim() ? parseNum(paidRaw) : total;

  if (paid > total) {
    setMessage(container, 'المدفوع أكبر من الإجمالي.', 'error');
    return;
  }

  const button = container.querySelector('[data-save-purchase]');
  if (button) button.disabled = true;

  try {
    const response = await fetch('/api/purchases', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        supplier_id: supplierId ? Number(supplierId) : null,
        payment_method: paymentMethod,
        discount,
        paid,
        items: draft.map(line => ({
          product_id: line.product_id,
          qty: line.qty,
          unit_cost: line.unit_cost
        }))
      })
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        body?.error === 'supplier_not_found' ? 'المورد مش موجود.'
          : body?.error === 'invalid_paid' ? 'المدفوع غير صالح.'
            : `حصل خطأ (${response.status})`
      );
    }

    draft = [];
    setMessage(container, 'تم حفظ فاتورة الشراء.', 'success');
    await mount(container);
    setMessage(container, 'تم حفظ فاتورة الشراء.', 'success');
  } catch (error) {
    setMessage(container, error.message, 'error');
    if (button) button.disabled = false;
  }
}

async function receive(container, purchaseId) {
  const card = container.querySelector(`[data-receive="${purchaseId}"]`)?.closest('.purchases-card');
  const inputs = card ? [...card.querySelectorAll('[data-receive-qty]')] : [];

  const items = inputs
    .map(input => ({
      id: Number(input.dataset.receiveQty),
      qty: parseNum(input.value)
    }))
    .filter(item => item.qty > 0);

  try {
    const response = await fetch(`/api/purchases/${purchaseId}/receive`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: items.length ? JSON.stringify({ items }) : '{}'
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      /* nothing_outstanding مش خطأ: الفاتورة خلص استلامها.
         بنقولها بالعربي وبنجدّد الشاشة زي النجاح، عشان الزرار يختفي. */
      if (body?.error === 'nothing_outstanding') {
        setMessage(container, 'مفيش باقي في الفاتورة دي — اتستلمت بالكامل.', 'success');
        await mount(container);
        setMessage(container, 'مفيش باقي في الفاتورة دي — اتستلمت بالكامل.', 'success');
        return;
      }

      throw new Error(
        body?.error === 'invalid_qty' ? 'الكمية أكبر من المتبقي.'
          : `حصل خطأ (${response.status})`
      );
    }

    setMessage(container, 'تم تسجيل الاستلام ورجع للمخزون.', 'success');
    await mount(container);
    setMessage(container, 'تم تسجيل الاستلام ورجع للمخزون.', 'success');
  } catch (error) {
    setMessage(container, error.message, 'error');
  }
}

async function cancel(container, purchaseId) {
  if (!window.confirm('تلغي فاتورة الشراء دي؟')) return;

  try {
    const response = await fetch(`/api/purchases/${purchaseId}/cancel`, { method: 'POST' });
    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        body?.error === 'purchase_has_receipts'
          ? 'مش ممكن الإلغاء — فيه بنود اتاستلمت.'
          : `حصل خطأ (${response.status})`
      );
    }

    setMessage(container, 'تم إلغاء الفاتورة.', 'success');
    await mount(container);
    setMessage(container, 'تم إلغاء الفاتورة.', 'success');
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
    <div class="page-loading" role="status" aria-live="polite">جاري تحميل المشتريات...</div>
  `;

  try {
    const purchasesResponse = await fetch('/api/purchases?limit=20', {
      signal: controller.signal
    });

    if (!purchasesResponse.ok) {
      throw new Error('تعذّر تحميل بيانات المشتريات.');
    }

    const body = await purchasesResponse.json();

    purchases = Array.isArray(body.purchases) ? body.purchases : [];
    suppliers = Array.isArray(body.suppliers) ? body.suppliers : [];
    products = Array.isArray(body.products) ? body.products : [];
    currency = body.currency || '';

    render(container);

    if (container.dataset.purchasesBound !== 'true') {
      container.dataset.purchasesBound = 'true';

      container.addEventListener('input', event => {
        const input = event.target.closest('input[inputmode="decimal"]');
        if (!input) return;
        const digits = digits(input.value.replace(/[^\d٠-٩.٫]/g, ''));
        if (digits !== input.value) input.value = digits;
      });

      container.addEventListener('click', event => {
        if (event.target.closest('[data-new-supplier]')) {
          showSupplierForm = !showSupplierForm;
          render(container);
          return;
        }

        if (event.target.closest('[data-save-supplier]')) {
          saveSupplier(container);
          return;
        }

        if (event.target.closest('[data-add-line]')) {
          const productId = Number(container.querySelector('[data-line-product]')?.value || 0);
          const qty = parseNum(container.querySelector('[data-line-qty]')?.value || '');
          const unitCost = parseNum(container.querySelector('[data-line-cost]')?.value || '');
          const product = products.find(item => Number(item.id) === productId);

          if (!product) {
            setMessage(container, 'اختار الصنف الأول.', 'error');
            return;
          }

          if (qty <= 0 || unitCost < 0) {
            setMessage(container, 'الكمية لازم تكون أكبر من صفر.', 'error');
            return;
          }

          draft.push({
            product_id: productId,
            name: product.name,
            qty,
            unit_cost: unitCost
          });

          const qtyInput = container.querySelector('[data-line-qty]');
          const costInput = container.querySelector('[data-line-cost]');
          if (qtyInput) qtyInput.value = '';
          if (costInput) costInput.value = '';

          setMessage(container, '');
          refreshTotals(container);
          return;
        }

        const removeButton = event.target.closest('[data-remove-line]');
        if (removeButton) {
          draft.splice(Number(removeButton.dataset.removeLine), 1);
          refreshTotals(container);
          return;
        }

        if (event.target.closest('[data-save-purchase]')) {
          savePurchase(container);
          return;
        }

        const receiveButton = event.target.closest('[data-receive]');
        if (receiveButton) {
          receive(container, Number(receiveButton.dataset.receive));
          return;
        }

        const cancelButton = event.target.closest('[data-cancel]');
        if (cancelButton) {
          cancel(container, Number(cancelButton.dataset.cancel));
        }
      });
    }
  } catch (error) {
    if (error.name === 'AbortError') return;

    console.error('Misk purchases:', error);

    if (mountedContainer === container) {
      container.innerHTML = `
        <div class="purchases-error" role="alert">
          تعذّر تحميل المشتريات.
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
  purchases = [];
  products = [];
  draft = [];
  showSupplierForm = false;
}
