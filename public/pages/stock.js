/* public/pages/stock.js */
'use strict';

import { isManager } from '/js/role.js';
import { parseNum, toArabicDigits } from '/js/number-input.js';

let requestController = null;
let mountedContainer = null;
let currentProducts = [];
let currentCurrency = '';
let currentFilter = 'all';
let currentQuery = '';
let currentCategory = 'all';
let currentState = null;
let managerAccess = false;
let activeDrawer = null;
let activeMenu = null;
let previousFocus = null;
let drawerRequest = null;

const MOVEMENT_LABELS = {
  stock_in: 'توريد',
  purchase: 'شراء',
  sale: 'بيع',
  return: 'مرتجع',
  adjustment: 'جرد'
};

const numberFormatter = new Intl.NumberFormat('ar-EG', {
  numberingSystem: 'arab',
  maximumFractionDigits: 3
});

const dateFormatter = new Intl.DateTimeFormat('ar-EG', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
});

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

function formatNumber(value) {
  return numberFormatter.format(numberValue(value));
}

function formatMoney(value) {
  const amount = formatNumber(value);
  return currentCurrency
    ? `${amount} ${escapeHtml(currentCurrency)}`
    : amount;
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : dateFormatter.format(date);
}

function getStockStatus(quantity, minQty) {
  const qty = numberValue(quantity);
  const min = numberValue(minQty);

  if (qty <= 0) {
    return { key: 'low', label: 'ناقص' };
  }

  if (qty <= (min > 0 ? min : 5)) {
    return { key: 'near', label: 'قريب' };
  }

  return { key: 'ok', label: 'متوفر' };
}

function getStatusCounts() {
  const counts = {
    all: currentProducts.length,
    low: 0,
    near: 0,
    ok: 0
  };

  currentProducts.forEach(product => {
    const status = getStockStatus(
      product.stock_qty,
      product.min_qty
    );

    counts[status.key] += 1;
  });

  return counts;
}

function matchesQuery(product, query) {
  if (!query) return true;

  const haystack = normalizeArabic([
    product.name,
    product.category,
    product.unit,
    product.pack_unit
  ].join(' '));

  return haystack.includes(query);
}

function getVisibleProducts() {
  return currentProducts.filter(product => {
    if (!matchesQuery(product, currentQuery)) return false;

    if (
      currentCategory !== 'all' &&
      String(product.category || 'بدون تصنيف') !== currentCategory
    ) {
      return false;
    }

    if (currentFilter === 'all') return true;

    return getStockStatus(
      product.stock_qty,
      product.min_qty
    ).key === currentFilter;
  });
}

function getCategories() {
  return [...new Set(
    currentProducts.map(product =>
      String(product.category || 'بدون تصنيف').trim()
    )
  )].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ar'));
}

function packLabel(product) {
  const factor = numberValue(product.pack_factor);

  if (
    factor <= 0 ||
    !String(product.pack_unit || '').trim()
  ) {
    return '';
  }

  return `${escapeHtml(product.pack_unit)} = ${formatNumber(factor)} ${escapeHtml(product.unit || 'قطعة')}`;
}

function productById(id) {
  return currentProducts.find(
    product => String(product.id) === String(id)
  );
}

function renderKpis() {
  const counts = getStatusCounts();

  const items = [
    { key: 'all', label: 'الكل', value: counts.all },
    { key: 'low', label: 'ناقص', value: counts.low },
    { key: 'near', label: 'قريب', value: counts.near },
    { key: 'ok', label: 'متوفر', value: counts.ok }
  ];

  return `
    <div class="stock-kpis" aria-label="فلترة المخزون">
      ${items.map(item => `
        <button
          type="button"
          class="stock-kpi ${currentFilter === item.key ? 'is-active' : ''}"
          data-stock-kpi="${item.key}"
          aria-pressed="${currentFilter === item.key ? 'true' : 'false'}"
        >
          <strong class="stock-kpi-value stock-numeric">${formatNumber(item.value)}</strong>
          <span class="stock-kpi-label">${item.label}</span>
        </button>
      `).join('')}
    </div>
  `;
}

function renderCategoryOptions() {
  const categories = getCategories();

  return `
    <option value="all">كل التصنيفات</option>
    ${categories.map(category => `
      <option
        value="${escapeHtml(category)}"
        ${currentCategory === category ? 'selected' : ''}
      >${escapeHtml(category)}</option>
    `).join('')}
  `;
}

function renderProductIdentity(product) {
  return `
    <div class="stock-product-info">
      <span class="stock-product-thumb">
        ${product.image_key && product.rev
          ? `<img src="/img/${encodeURIComponent(product.id)}?v=${encodeURIComponent(product.rev)}" alt="" loading="lazy" width="40" height="40">`
          : '<img src="/icons/product-placeholder.png" alt="" width="40" height="40">'}
      </span>
      <span class="stock-product-copy">
        <strong class="stock-product-name">${escapeHtml(product.name || 'بدون اسم')}</strong>
        <span class="stock-product-category">${escapeHtml(product.category || 'بدون تصنيف')}</span>
      </span>
    </div>
  `;
}

function renderBalance(product) {
  const status = getStockStatus(
    product.stock_qty,
    product.min_qty
  );

  return `
    <span class="stock-balance">
      <span class="stock-status ${status.key}">${status.label}</span>
      <strong class="stock-numeric">${formatNumber(product.stock_qty)} ${escapeHtml(product.unit || '')}</strong>
    </span>
  `;
}

function renderMenu(product) {
  const id = escapeHtml(product.id);

  return `
    <span class="stock-menu-wrap">
      <button
        type="button"
        class="stock-menu-trigger"
        data-stock-menu-trigger="${id}"
        aria-label="إجراءات ${escapeHtml(product.name || 'الصنف')}"
        aria-haspopup="true"
        aria-expanded="false"
      >⋯</button>
      <span
        class="stock-row-menu"
        data-stock-menu="${id}"
        hidden
      >
        <button type="button" data-stock-action="details" data-product-id="${id}">
          تفاصيل وحركة
        </button>
        <button type="button" data-stock-action="adjust" data-product-id="${id}">
          جرد/تعديل
        </button>
      </span>
    </span>
  `;
}

function renderTableRows(products) {
  return products.map(product => `
    <tr data-product-row="${escapeHtml(product.id)}">
      <td class="stock-product-cell">
        ${renderProductIdentity(product)}
      </td>
      <td>${renderBalance(product)}</td>
      <td class="stock-numeric">${formatNumber(product.min_qty)} ${escapeHtml(product.unit || '')}</td>
      <td class="stock-numeric">${formatMoney(product.sale_price)}</td>
      ${managerAccess ? `
        <td class="stock-numeric">${formatMoney(product.cost_per_unit)}</td>
      ` : ''}
      <td class="stock-actions-cell">
        ${renderMenu(product)}
      </td>
    </tr>
  `).join('');
}

function renderMobileCards(products) {
  return products.map(product => `
    <article class="stock-mobile-card" data-product-card="${escapeHtml(product.id)}">
      <div class="stock-mobile-card-head">
        <div class="stock-mobile-card-title">
          ${renderProductIdentity(product)}
        </div>
        ${renderBalance(product)}
      </div>

      <div class="stock-mobile-card-stats">
        <div class="stock-mobile-stat">
          <span>سعر البيع</span>
          <strong class="stock-numeric">${formatMoney(product.sale_price)}</strong>
        </div>
        ${managerAccess ? `
          <div class="stock-mobile-stat">
            <span>التكلفة</span>
            <strong class="stock-numeric">${formatMoney(product.cost_per_unit)}</strong>
          </div>
        ` : ''}
        <div class="stock-mobile-stat">
          <span>الحد الأدنى</span>
          <strong class="stock-numeric">${formatNumber(product.min_qty)} ${escapeHtml(product.unit || '')}</strong>
        </div>
      </div>

      <div class="stock-mobile-card-actions">
        <button
          type="button"
          class="stock-mobile-open"
          data-stock-action="details"
          data-product-id="${escapeHtml(product.id)}"
        >تفاصيل وحركة</button>
        <button
          type="button"
          class="stock-mobile-open"
          data-stock-action="adjust"
          data-product-id="${escapeHtml(product.id)}"
        >جرد/تعديل</button>
      </div>
    </article>
  `).join('');
}

function renderEmptyState() {
  return `
    <div class="stock-empty">
      <img src="/icons/box.webp" alt="" width="42" height="42">
      <strong>مفيش أصناف مطابقة</strong>
      <p>جرّب تغيير البحث أو حالة المخزون أو التصنيف.</p>
      <button type="button" data-stock-add>إضافة صنف</button>
    </div>
  `;
}

function renderResults(container) {
  const visible = getVisibleProducts();
  const tableBody = container.querySelector('[data-stock-table-body]');
  const mobileList = container.querySelector('[data-stock-mobile-list]');
  const resultCount = container.querySelector('[data-stock-count]');
  const empty = container.querySelector('[data-stock-empty]');
  const tablePanel = container.querySelector('.stock-table-panel');

  if (resultCount) {
    resultCount.textContent = formatNumber(visible.length);
  }

  if (tableBody) {
    tableBody.innerHTML = visible.length
      ? renderTableRows(visible)
      : '';
  }

  if (mobileList) {
    mobileList.innerHTML = visible.length
      ? renderMobileCards(visible)
      : '';
  }

  if (empty) {
    empty.innerHTML = visible.length ? '' : renderEmptyState();
    empty.hidden = Boolean(visible.length);
  }

  if (tablePanel) {
    tablePanel.hidden = !visible.length;
  }

  const kpis = container.querySelector('.stock-kpis');
  if (kpis) {
    kpis.outerHTML = renderKpis();
  }
}

function render(container) {
  const categories = renderCategoryOptions();

  container.innerHTML = `
    <section class="stock-page" aria-label="المخزون">

      ${renderKpis()}

      <div class="stock-toolbar">
        <label class="stock-search">
          <span class="stock-visually-hidden">ابحث عن صنف</span>
          <input
            type="search"
            data-stock-search
            value="${escapeHtml(currentQuery)}"
            placeholder="ابحث باسم الصنف أو التصنيف..."
            autocomplete="off"
          >
        </label>

        <label class="stock-category">
          <span class="stock-visually-hidden">اختيار التصنيف</span>
          <select class="stock-category-select" data-stock-category>
            ${categories}
          </select>
        </label>

        <button type="button" class="stock-add-button" data-stock-add>
          + صنف جديد
        </button>
      </div>

      <section class="stock-table-panel" aria-label="جدول المخزون">
        <div class="stock-table-scroll">
          <table class="stock-table">
            <thead>
              <tr>
                <th scope="col">الصنف</th>
                <th scope="col">الرصيد</th>
                <th scope="col">الحد الأدنى</th>
                <th scope="col">سعر البيع</th>
                ${managerAccess ? '<th scope="col">التكلفة</th>' : ''}
                <th scope="col" class="stock-actions-cell">إجراءات</th>
              </tr>
            </thead>
            <tbody data-stock-table-body></tbody>
          </table>
        </div>

        <div class="stock-mobile-list" data-stock-mobile-list></div>
      </section>

      <div data-stock-empty hidden></div>

      <p class="stock-visually-hidden" aria-live="polite" data-stock-count>0</p>
      <div data-stock-drawer-host></div>
    </section>
  `;

  const search = container.querySelector('[data-stock-search]');
  const category = container.querySelector('[data-stock-category]');

  search.addEventListener('input', event => {
    currentQuery = normalizeArabic(event.target.value);
    renderResults(container);
  });

  category.addEventListener('change', event => {
    currentCategory = event.target.value;
    renderResults(container);
  });

  renderResults(container);
}

function closeMenu() {
  if (!activeMenu || !mountedContainer) return;

  const menu = mountedContainer.querySelector(
    `[data-stock-menu="${CSS.escape(activeMenu)}"]`
  );

  const trigger = mountedContainer.querySelector(
    `[data-stock-menu-trigger="${CSS.escape(activeMenu)}"]`
  );

  if (menu) menu.hidden = true;
  if (trigger) trigger.setAttribute('aria-expanded', 'false');

  activeMenu = null;
}

function toggleMenu(id) {
  if (activeMenu === String(id)) {
    closeMenu();
    return;
  }

  closeMenu();

  const menu = mountedContainer.querySelector(
    `[data-stock-menu="${CSS.escape(String(id))}"]`
  );

  const trigger = mountedContainer.querySelector(
    `[data-stock-menu-trigger="${CSS.escape(String(id))}"]`
  );

  if (!menu || !trigger) return;

  menu.hidden = false;
  trigger.setAttribute('aria-expanded', 'true');
  activeMenu = String(id);
}

function goToProducts() {
  closeDrawer();

  if (window.location.hash === '#/products') {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }

  window.location.hash = '#/products';
}

function renderMovementRow(movement) {
  const qty = numberValue(movement.qty);
  const sign = qty > 0 ? 'in' : 'out';
  const label = MOVEMENT_LABELS[movement.type] || movement.type || 'حركة';

  return `
    <li class="stock-movement ${sign}">
      <div class="stock-movement-main">
        <strong>${escapeHtml(label)}</strong>
        <strong class="stock-movement-qty stock-numeric">
          ${qty > 0 ? '+' : ''}${formatNumber(qty)}
        </strong>
      </div>
      <div class="stock-movement-meta">
        <span>${formatDate(movement.at)}</span>
        ${movement.note ? `<span>${escapeHtml(movement.note)}</span>` : ''}
      </div>
    </li>
  `;
}

async function loadMovements(productId) {
  const response = await fetch(
    `/api/products/${encodeURIComponent(productId)}/movements?limit=50`,
    {
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    }
  );

  const body = await response.json().catch(() => null);

  if (!response.ok || !body) {
    throw new Error(
      body?.error || `تعذّر تحميل سجل الحركة (${response.status}).`
    );
  }

  return body;
}

function drawerMarkup(product, initialTab) {
  const pack = packLabel(product);

  return `
    <div class="stock-drawer-backdrop" data-stock-backdrop></div>

    <aside
      class="stock-drawer"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stock-drawer-title"
      tabindex="-1"
      data-stock-drawer
    >
      <header class="stock-drawer-head">
        <div class="stock-drawer-heading">
          <h2 id="stock-drawer-title">${escapeHtml(product.name || 'بدون اسم')}</h2>
          <p>
            ${escapeHtml(product.category || 'بدون تصنيف')}
            ${pack ? ` · ${pack}` : ''}
          </p>
        </div>
        <button
          type="button"
          class="stock-drawer-close"
          data-stock-close
          aria-label="إغلاق"
        >×</button>
      </header>

      <div class="stock-drawer-body">
        <div class="stock-detail-stats">
          <div class="stock-detail-stat">
            <span>الرصيد الحالي</span>
            <strong class="stock-numeric" data-stock-current-qty>
              ${formatNumber(product.stock_qty)} ${escapeHtml(product.unit || '')}
            </strong>
          </div>

          <div class="stock-detail-stat">
            <span>الحد الأدنى</span>
            <strong class="stock-numeric">
              ${formatNumber(product.min_qty)} ${escapeHtml(product.unit || '')}
            </strong>
          </div>

          <div class="stock-detail-stat">
            <span>سعر البيع</span>
            <strong class="stock-numeric">${formatMoney(product.sale_price)}</strong>
          </div>

          ${managerAccess ? `
            <div class="stock-detail-stat">
              <span>التكلفة</span>
              <strong class="stock-numeric">${formatMoney(product.cost_per_unit)}</strong>
            </div>
          ` : ''}

          <div class="stock-detail-stat">
            <span>الوحدة</span>
            <strong>${escapeHtml(product.unit || '—')}</strong>
          </div>

          <div class="stock-detail-stat">
            <span>حالة الصنف</span>
            <strong>${product.active === false ? 'غير نشط' : 'نشط'}</strong>
          </div>
        </div>

        <section aria-labelledby="stock-adjust-title">
          <h3 class="stock-section-title" id="stock-adjust-title">جرد / تعديل الرصيد</h3>

          <form class="stock-adjust-form" data-stock-adjust-form>
            <p>اكتب الرصيد الفعلي بعد الجرد. لازم تسجل سبب التعديل عشان يظهر في سجل الحركة.</p>

            <div class="stock-form-field">
              <label for="stock-new-qty">الرصيد الفعلي بعد الجرد</label>
              <input
                id="stock-new-qty"
                type="text"
                inputmode="decimal"
                dir="ltr"
                data-field="new-qty"
                value="${escapeHtml(toArabicDigits(String(numberValue(product.stock_qty))))}"
                autocomplete="off"
                required
              >
            </div>

            <div class="stock-form-field">
              <label for="stock-adjust-reason">سبب التعديل</label>
              <input
                id="stock-adjust-reason"
                type="text"
                data-field="reason"
                maxlength="120"
                placeholder="مثال: جرد أسبوعي - فرق ٢ قطعة"
                autocomplete="off"
                required
              >
            </div>

            <div class="stock-adjust-actions">
              <button type="submit" class="stock-primary">حفظ التعديل</button>
              <button type="button" class="stock-secondary" data-stock-close>إلغاء</button>
            </div>

            <p class="stock-adjust-error" data-stock-adjust-error role="alert"></p>
          </form>
        </section>

        <section aria-labelledby="stock-movements-title">
          <h3 class="stock-section-title" id="stock-movements-title">سجل الحركة</h3>
          <ul class="stock-movements-list" data-stock-movements>
            <li class="stock-movement-empty">جاري تحميل سجل الحركة...</li>
          </ul>
        </section>
      </div>
    </aside>
  `;
}

function closeDrawer() {
  if (!activeDrawer) return;

  drawerRequest?.abort();
  drawerRequest = null;

  const host = mountedContainer?.querySelector('[data-stock-drawer-host]');

  if (host) host.innerHTML = '';

  activeDrawer = null;

  if (previousFocus && document.contains(previousFocus)) {
    previousFocus.focus();
  }

  previousFocus = null;
}

function fillMovements(list, movements) {
  list.innerHTML = movements.length
    ? movements.map(renderMovementRow).join('')
    : '<li class="stock-movement-empty">مفيش حركة مسجلة للصنف ده.</li>';
}

async function openProductDetails(product, initialTab = 'details') {
  if (!mountedContainer) return;

  closeMenu();
  closeDrawer();

  const host = mountedContainer.querySelector('[data-stock-drawer-host]');
  if (!host) return;

  previousFocus = document.activeElement;
  activeDrawer = String(product.id);

  host.innerHTML = drawerMarkup(product, initialTab);

  const drawer = host.querySelector('[data-stock-drawer]');
  const backdrop = host.querySelector('[data-stock-backdrop]');
  const list = host.querySelector('[data-stock-movements]');
  const form = host.querySelector('[data-stock-adjust-form]');

  requestAnimationFrame(() => {
    if (!drawer || !host.contains(drawer)) return;

    backdrop.classList.add('is-open');
    drawer.classList.add('is-open');
    drawer.focus();
  });

  drawerRequest = new AbortController();

  const movementController = drawerRequest;

  loadMovements(product.id)
    .then(body => {
      if (
        movementController.signal.aborted ||
        activeDrawer !== String(product.id) ||
        !list.isConnected
      ) {
        return;
      }

      fillMovements(
        list,
        Array.isArray(body.movements) ? body.movements : []
      );
    })
    .catch(error => {
      if (error.name === 'AbortError') return;
      if (!list.isConnected) return;

      list.innerHTML = `
        <li class="stock-movement-empty">
          ${escapeHtml(error.message || 'تعذّر تحميل سجل الحركة.')}
        </li>
      `;
    });

  form.addEventListener('submit', event => {
    saveAdjustment(event, product, form);
  });
}

function adjustmentErrorMessage(code, status) {
  const messages = {
    reason_required: 'السبب مطلوب (٣ أحرف على الأقل).',
    no_change: 'الرصيد زي ما هو — مفيش تغيير يتسجل.',
    invalid_adjust: 'قيمة الرصيد غير صحيحة.',
    not_found: 'الصنف مش موجود.'
  };

  return messages[code] || `تعذّر حفظ التعديل (${status}).`;
}

async function saveAdjustment(event, product, form) {
  event.preventDefault();

  if (form.dataset.busy === '1') return;

  const errorElement = form.querySelector('[data-stock-adjust-error]');
  const qtyInput = form.querySelector('[data-field="new-qty"]');
  const reasonInput = form.querySelector('[data-field="reason"]');
  const submitButton = form.querySelector('[type="submit"]');

  errorElement.textContent = '';

  const newQty = parseNum(qtyInput.value);
  const reason = reasonInput.value.trim();

  if (!Number.isFinite(newQty) || newQty < 0) {
    errorElement.textContent = 'اكتب الرصيد الفعلي كرقم صحيح أو عشري.';
    qtyInput.focus();
    return;
  }

  if (reason.length < 3) {
    errorElement.textContent = 'السبب مطلوب (٣ أحرف على الأقل).';
    reasonInput.focus();
    return;
  }

  form.dataset.busy = '1';
  submitButton.disabled = true;
  submitButton.textContent = 'جاري الحفظ...';

  try {
    const response = await fetch(
      `/api/products/${encodeURIComponent(product.id)}/adjust`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          new_qty: newQty,
          reason
        })
      }
    );

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      const code = body?.error || '';
      throw new Error(adjustmentErrorMessage(code, response.status));
    }

    await refresh(mountedContainer);
    closeDrawer();
  } catch (error) {
    errorElement.textContent = error.message || 'تعذّر حفظ التعديل.';
  } finally {
    form.dataset.busy = '0';

    if (submitButton.isConnected) {
      submitButton.disabled = false;
      submitButton.textContent = 'حفظ التعديل';
    }
  }
}

async function refresh(container) {
  if (!container || mountedContainer !== container) return;

  const response = await fetch('/api/state', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store'
  });

  if (!response.ok) {
    throw new Error(`تعذّر تحديث المخزون (${response.status}).`);
  }

  const data = await response.json();

  currentState = data;
  currentProducts = Array.isArray(data.products) ? data.products : [];
  currentCurrency = data.settings?.currency || '';

  const oldCategory = currentCategory;
  const categories = getCategories();

  if (
    oldCategory !== 'all' &&
    !categories.includes(oldCategory)
  ) {
    currentCategory = 'all';
  }

  const categorySelect = container.querySelector('[data-stock-category]');
  if (categorySelect) {
    categorySelect.innerHTML = renderCategoryOptions();
    categorySelect.value = currentCategory;
  }

  renderResults(container);
}

function handleContainerClick(event) {
  const kpi = event.target.closest('[data-stock-kpi]');

  if (kpi) {
    currentFilter = kpi.dataset.stockKpi;
    renderResults(mountedContainer);
    return;
  }

  const menuTrigger = event.target.closest('[data-stock-menu-trigger]');

  if (menuTrigger) {
    toggleMenu(menuTrigger.dataset.stockMenuTrigger);
    return;
  }

  const action = event.target.closest('[data-stock-action]');

  if (action) {
    const product = productById(action.dataset.productId);
    if (!product) return;

    const actionType = action.dataset.stockAction;
    closeMenu();

    openProductDetails(
      product,
      actionType === 'adjust' ? 'adjust' : 'details'
    );

    return;
  }

  if (event.target.closest('[data-stock-add]')) {
    goToProducts();
    return;
  }

  if (
    event.target.closest('[data-stock-close]') ||
    event.target.closest('[data-stock-backdrop]')
  ) {
    closeDrawer();
  }
}

function handleDocumentPointerDown(event) {
  if (!activeMenu || !mountedContainer) return;

  const menu = mountedContainer.querySelector(
    `[data-stock-menu="${CSS.escape(activeMenu)}"]`
  );

  const trigger = mountedContainer.querySelector(
    `[data-stock-menu-trigger="${CSS.escape(activeMenu)}"]`
  );

  if (
    menu?.contains(event.target) ||
    trigger?.contains(event.target)
  ) {
    return;
  }

  closeMenu();
}

function handleDocumentKeyDown(event) {
  if (event.key === 'Escape') {
    if (activeDrawer) {
      closeDrawer();
      return;
    }

    closeMenu();
  }

  if (event.key !== 'Tab' || !activeDrawer || !mountedContainer) {
    return;
  }

  const drawer = mountedContainer.querySelector('[data-stock-drawer]');
  if (!drawer) return;

  const focusable = [...drawer.querySelectorAll(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )].filter(element => element.offsetParent !== null);

  if (!focusable.length) return;

  const first = focusable[0];
  const last = focusable[focusable.length - 1];

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function attachEvents(container) {
  container.addEventListener('click', handleContainerClick);
  document.addEventListener('pointerdown', handleDocumentPointerDown);
  document.addEventListener('keydown', handleDocumentKeyDown);
}

function detachEvents(container) {
  if (container) {
    container.removeEventListener('click', handleContainerClick);
  }

  document.removeEventListener('pointerdown', handleDocumentPointerDown);
  document.removeEventListener('keydown', handleDocumentKeyDown);
}

export async function mount(container, state) {
  if (!container) return;

  if (requestController) {
    requestController.abort();
  }

  if (mountedContainer) {
    detachEvents(mountedContainer);
    closeDrawer();
  }

  const controller = new AbortController();
  requestController = controller;
  mountedContainer = container;

  container.innerHTML = `
    <div class="stock-loading" role="status">
      جاري تحميل المخزون...
    </div>
  `;

  try {
    managerAccess = Boolean(await Promise.resolve(isManager()));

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

    if (
      controller.signal.aborted ||
      mountedContainer !== container
    ) {
      return;
    }

    if (!data || typeof data !== 'object') {
      throw new Error('استجابة /api/state غير صالحة.');
    }

    currentState = data;
    currentProducts = Array.isArray(data.products) ? data.products : [];
    currentCurrency = data.settings?.currency || '';

    currentFilter = 'all';
    currentQuery = '';
    currentCategory = 'all';

    render(container);
    attachEvents(container);
  } catch (error) {
    if (error.name === 'AbortError') return;

    console.error('Misk stock:', error);

    if (mountedContainer === container) {
      container.innerHTML = `
        <div class="stock-error" role="alert">
          <strong>تعذّر تحميل المخزون.</strong>
          <span>${escapeHtml(error.message)}</span>
          <button type="button" data-stock-retry>إعادة المحاولة</button>
        </div>
      `;

      container.querySelector('[data-stock-retry]')?.addEventListener(
        'click',
        () => mount(container, null),
        { once: true }
      );
    }
  }
}

export function unmount() {
  if (mountedContainer) {
    detachEvents(mountedContainer);
  }

  requestController?.abort();
  requestController = null;

  drawerRequest?.abort();
  drawerRequest = null;

  closeDrawer();
  closeMenu();

  mountedContainer = null;
  currentProducts = [];
  currentCurrency = '';
  currentFilter = 'all';
  currentQuery = '';
  currentCategory = 'all';
  currentState = null;
  managerAccess = false;
  activeDrawer = null;
  activeMenu = null;
  previousFocus = null;
}
