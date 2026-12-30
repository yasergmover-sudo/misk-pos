'use strict';

import { isManager } from '../js/role.js';

import { openStockInDialog } from '/js/stock-in.js';
let requestController = null;
let mountedContainer = null;
let products = [];
let currency = '';
let query = '';

const KIND_LABELS = {
  oil: 'زيت',
  bottle: 'زجاجة',
  supply: 'مستلزم',
  resale: 'جاهز',
  mixed: 'معتّق'
};

function kindLabel(value) {
  return KIND_LABELS[value] || value || '';
}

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

function normalizeArabic(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

function numberValue(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

const formatter = new Intl.NumberFormat('ar-EG', {
  maximumFractionDigits: 2
});

function formatNumber(value) {
  return formatter.format(numberValue(value));
}

function formatMoney(value) {
  const amount = formatNumber(value);
  return currency ? `${amount} ${escapeHtml(currency)}` : amount;
}

function visibleProducts() {
  if (!query) return products;

  return products.filter(product => {
    const text = normalizeArabic([
      product.name,
      product.category,
      kindLabel(product.kind),
      product.unit
    ].join(' '));

    return text.includes(query);
  });
}

function renderRows(items) {
  if (!items.length) {
    return `
      <tr>
        <td colspan="6" class="products-empty-cell">
          لا توجد منتجات مطابقة.
        </td>
      </tr>
    `;
  }

  return items.map(product => {
    const packFactor = Number(product.pack_factor) || 0;
    const packLabel = packFactor > 0 && String(product.pack_unit || '').trim()
      ? `${escapeHtml(product.pack_unit)} = ${formatNumber(packFactor)} ${escapeHtml(product.unit || '')}`
      : '';

    const inactive = Number(product.active) === 0;

    const unitLabel = String(product.unit || '').trim();
    const sizeLabel = product.size_ml == null ? '' : `${formatNumber(product.size_ml)} مل`;
    const unitMeta = [unitLabel, sizeLabel].filter(Boolean).join(' ');

    const meta = [
      escapeHtml(kindLabel(product.kind) || '—'),
      unitMeta ? escapeHtml(unitMeta) : '',
      packLabel,
      inactive ? '<span class="products-badge">موقوف</span>' : ''
    ].filter(Boolean).join(' · ');

    return `
    <tr class="${inactive ? 'is-inactive' : ''}">
      <td class="products-name">
        <strong>${escapeHtml(product.name || 'بدون اسم')}</strong>
        <span>${meta}</span>
      </td>
      <td>${escapeHtml(product.category || '—')}</td>
      <td class="numeric">${formatNumber(product.stock_qty)}</td>
      <td class="money">${formatMoney(product.sale_price)}</td>
      ${isManager() ? `<td class="money">${formatMoney(product.cost_per_unit)}</td>` : ''}
      <td class="products-stockin-cell">
        <button type="button" class="products-stockin" data-stock-in="${escapeHtml(product.id)}">+ مخزون</button>
        <button type="button" class="products-edit" data-edit-product="${escapeHtml(product.id)}">تعديل</button>
        <button type="button" class="products-toggle" data-toggle-product="${escapeHtml(product.id)}">${inactive ? 'تفعيل' : 'إيقاف'}</button>
        ${isManager() ? `<button type="button" class="products-delete" data-delete-product="${escapeHtml(product.id)}">حذف</button>` : ""}
      </td>
    </tr>
  `;
  }).join('');
}

function updateRows(container) {
  const items = visibleProducts();
  const body = container.querySelector('[data-products-rows]');
  const count = container.querySelector('[data-products-count]');

  if (body) body.innerHTML = renderRows(items);
  if (count) count.textContent = formatNumber(items.length);
}

function render(container) {
  container.innerHTML = `
    <section class="products-page" aria-labelledby="products-title">
      <header class="page-heading">
        <div>
          <h1 id="products-title">المنتجات</h1>
          <p>بيانات المنتجات المسجلة في المحل.</p>
        </div>
        <button type="button" class="products-new" data-new-product>+ منتج جديد</button>
      </header>

      <section class="products-panel">
        <div class="products-toolbar">
          <label class="products-search">
            <span class="visually-hidden">ابحث عن منتج</span>
            <input
              type="search"
              data-products-search
              placeholder="ابحث باسم المنتج أو التصنيف..."
              autocomplete="off"
            >
          </label>
          <div class="products-count">
            <span>عدد المنتجات:</span>
            <strong class="numeric" data-products-count>0</strong>
          </div>
        </div>

        <div class="products-table-wrap">
          <table class="products-table">
            <thead>
              <tr>
                <th scope="col">المنتج</th>
                <th scope="col">التصنيف</th>
                <th scope="col" class="numeric">الرصيد</th>
                <th scope="col" class="money">سعر البيع</th>
                ${isManager() ? '<th scope="col" class="money">تكلفة الوحدة</th>' : ''}
                <th scope="col">إجراءات</th>
              </tr>
            </thead>
            <tbody data-products-rows></tbody>
          </table>
        </div>
      </section>
    </section>
  `;

  const search = container.querySelector('[data-products-search]');

  search.addEventListener('input', event => {
    query = normalizeArabic(event.target.value);
    updateRows(container);
  });

  updateRows(container);

}

document.addEventListener('products:changed', () => {
  if (mountedContainer) mount(mountedContainer, null);
});

async function toggleProduct(container, product) {
  const nextActive = Number(product.active) === 0;

  try {
    const response = await fetch(`/api/products/${product.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: nextActive })
    });

    if (!response.ok) throw new Error(`تعذّر تغيير حالة الصنف (${response.status}).`);

    await mount(container, null);
  } catch (error) {
    alert(error.message);
  }
}

async function openDeletePreview(container, product) {
  let body = null;

  try {
    const response = await fetch(`/api/products/${product.id}/delete-preview`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    });
    body = await response.json().catch(() => null);
    if (!response.ok || !body) throw new Error('تعذّر جلب معاينة الحذف.');
  } catch (error) {
    alert(error.message);
    return;
  }

  const usage = body.usage || {};
  const dialog = document.createElement('dialog');
  dialog.dir = 'rtl';
  dialog.className = 'products-dialog';

  dialog.innerHTML = `
    <h3>حذف «${escapeHtml(product.name || '')}»</h3>
    <p class="products-dialog-hint">دي معاينة اللي هيتأثر بالحذف:</p>
    <ul class="products-usage">
      <li><span>بنود فواتير بيع</span><strong class="numeric">${formatNumber(usage.sale_lines || 0)}</strong></li>
      <li><span>بنود مرتجعات</span><strong class="numeric">${formatNumber(usage.return_lines || 0)}</strong></li>
      <li><span>بنود مشتريات</span><strong class="numeric">${formatNumber(usage.purchase_lines || 0)}</strong></li>
      <li><span>حركات مخزون</span><strong class="numeric">${formatNumber(usage.movements || 0)}</strong></li>
    </ul>
    <p class="products-dialog-note">${escapeHtml(body.recommendation || '')}</p>
    <div class="products-dialog-actions">
      ${body.can_delete
        ? '<button type="button" class="products-danger" data-confirm-delete>تأكيد الحذف نهائيًا</button>'
        : '<button type="button" class="products-primary" data-deactivate>إيقاف الصنف</button>'}
      <button type="button" class="products-cancel" data-cancel>إلغاء</button>
    </div>
  `;

  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close());

  dialog.querySelector('[data-confirm-delete]')?.addEventListener('click', async () => {
    try {
      const response = await fetch(`/api/products/${product.id}`, { method: 'DELETE' });
      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          result?.error === 'product_in_use'
            ? 'الصنف عليه حركة — استخدم الإيقاف بدل الحذف.'
            : `تعذّر الحذف (${response.status}).`
        );
      }

      dialog.close();
      await mount(container, null);
    } catch (error) {
      alert(error.message);
    }
  });

  dialog.querySelector('[data-deactivate]')?.addEventListener('click', async () => {
    dialog.close();
    await toggleProduct(container, { ...product, active: 1 });
  });

  dialog.showModal();
}

export async function mount(container, state) {
  mountedContainer = container;

  if (requestController) requestController.abort();

  const controller = new AbortController();
  requestController = controller;

  container.innerHTML = `
    <div class="products-loading" role="status">
      جاري تحميل المنتجات...
    </div>
  `;

  try {
    let data = state;

    if (!data) {
      const response = await fetch('/api/state', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });

      if (!response.ok) {
        throw new Error(`تعذّر تحميل الحالة (${response.status}).`);
      }

      data = await response.json();
    }

    if (controller.signal.aborted || mountedContainer !== container) return;

    if (!data || typeof data !== 'object') {
      throw new Error('استجابة /api/state غير صالحة.');
    }

    products = Array.isArray(data.products) ? data.products : [];
    currency = data.settings?.currency || '';
    query = '';

    render(container);

    if (container.dataset.productsClickBound !== 'true') {
      container.dataset.productsClickBound = 'true';
    container.addEventListener('click', event => {
      if (event.target.closest('[data-new-product]')) {
        window.ProductForm?.open(null);
        return;
      }

      const editButton = event.target.closest('[data-edit-product]');
      if (editButton) {
        const product = products.find(
          item => String(item.id) === String(editButton.dataset.editProduct)
        );
        if (product) window.ProductForm?.open(product);
        return;
      }

      const toggleButton = event.target.closest('[data-toggle-product]');
      if (toggleButton) {
        const product = products.find(
          item => String(item.id) === String(toggleButton.dataset.toggleProduct)
        );
        if (product) toggleProduct(container, product);
        return;
      }

      const deleteButton = event.target.closest('[data-delete-product]');
      if (deleteButton) {
        const product = products.find(
          item => String(item.id) === String(deleteButton.dataset.deleteProduct)
        );
        if (product) openDeletePreview(container, product);
        return;
      }

      const button = event.target.closest('[data-stock-in]');
      if (!button) return;

      const id = button.dataset.stockIn;
      const product = products.find(item => String(item.id) === String(id));
      if (!product) return;

      openStockInDialog({
        product,
        currency,
        onSaved: () => mount(container, null)
      });
    });
    }
  } catch (error) {
    if (error.name === 'AbortError') return;

    console.error('Misk products:', error);

    if (mountedContainer === container) {
      container.innerHTML = `
        <div class="products-error" role="alert">
          تعذّر تحميل المنتجات.
          <span>${escapeHtml(error.message)}</span>
          <button type="button" data-products-retry>إعادة المحاولة</button>
        </div>
      `;

      container.querySelector('[data-products-retry]')?.addEventListener(
        'click',
        () => mount(container, null),
        { once: true }
      );
    }
  }
}

export function unmount() {
  requestController?.abort();
  requestController = null;
  mountedContainer = null;
  products = [];
  currency = '';
  query = '';
}
