/* public/pages/stock.js */

'use strict';

import { isManager, hasPermission } from '/js/role.js';

import { parseNum, toArabicDigits } from '/js/number-input.js';

import { money, headline, quantity, digits } from '../js/money.js';

let requestController = null;

let mountedContainer = null;

let currentProducts = [];

let currentCurrency = '';

let currentFilter = 'all';

let currentQuery = '';

let currentCategory = 'all';

let currentTab = 'balance';

let movementsCache = null;
let adjustmentIdempotencyKey = null;

let movementsLoading = false;

let movementFilters = { type: '', productId: '', from: '', to: '' };

let currentState = null;

let managerAccess = false;

let stockAccess = false;

let activeDrawer = null;

let activeMenu = null;

let previousFocus = null;

let drawerRequest = null;

const dateFormatter = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
});
import { openStockInDialog } from '/js/stock-in.js';

let activeTester = null;

let stockEventHandlers = null;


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
  return quantity(numberValue(value));
}

function formatMoney(value) {
  const amount = money(numberValue(value));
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
  const threshold = min > 0 ? min : 5;

  if (qty <= 0) {
    return { key: 'out', label: 'خلص' };
  }

  if (qty < threshold) {
    return { key: 'low', label: 'ناقص' };
  }

  if (qty <= threshold * 1.2) {
    return { key: 'near', label: 'قريب' };
  }

  return { key: 'ok', label: 'متوفر' };
}

function getStatusCounts() {
  const counts = {
    all: currentProducts.length,
    out: 0,
    low: 0,
    near: 0,
    ok: 0
  };

  currentProducts.forEach(product => {
    const status = getStockStatus(
      product.stock_qty,
      product.min_qty
    );

    if (Object.prototype.hasOwnProperty.call(counts, status.key)) {
      counts[status.key] += 1;
    }
  });

  return counts;
}

function matchesQuery(product, query) {
  if (!query) return true;

  const haystack = normalizeArabic([
    product.name,
    product.category,
    product.manufacturer,
    product.code,
    product.barcode,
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
      String(product.category || 'بدون تصنيف').trim() !== currentCategory.trim()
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

const STOCK_TABS = [
  { key: 'balance', label: 'المخزون' },
  { key: 'materials', label: 'مواد التركيب' },
  { key: 'movements', label: 'سجل الحركة' },
  { key: 'expiring', label: 'قرب تنتهي' }
];

function renderTabs() {
  return `
    <nav class="stock-tabs" aria-label="تبويبات المخزون">
      ${STOCK_TABS.map(tab => `
        <button
          type="button"
          class="stock-tab ${currentTab === tab.key ? 'is-active' : ''}"
          data-stock-tab="${tab.key}"
          aria-pressed="${currentTab === tab.key ? 'true' : 'false'}"
        >
          ${tab.label}
        </button>
      `).join('')}
    </nav>
  `;
}

function renderKpis() {
  const counts = getStatusCounts();
  const now = new Date();
  const limit = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);

  const expiringCount = currentProducts.filter(product => {
    if (!product.expiry_date) return false;

    const expiry = new Date(`${product.expiry_date}T00:00:00`);
    return !Number.isNaN(expiry.getTime()) && expiry <= limit;
  }).length;

  const items = [
    { key: 'all', label: 'الكل', value: counts.all },
    { key: 'out', label: 'خلص', value: counts.out },
    { key: 'low', label: 'ناقص', value: counts.low },
    { key: 'near', label: 'قريب', value: counts.near },
    { key: 'ok', label: 'متوفر', value: counts.ok },
    { key: 'expiring', label: 'قرب تنتهي', value: expiringCount }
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

function renderBalance(products) {
  const showSize = products.some(product =>
    product.size_ml != null && Number.isFinite(Number(product.size_ml))
  );

  if (!products.length) {
    return `
      <div class="stock-empty">
        <img src="/icons/product-placeholder.png" alt="" width="42" height="42">
        <strong>مفيش أصناف مطابقة</strong>
        <p>جرّب تغيير البحث أو حالة المخزون أو التصنيف.</p>
        <button type="button" data-stock-add>إضافة صنف</button>
      </div>
    `;
  }

  return `
    <section class="stock-table-panel" aria-label="جدول المخزون">
      <div class="stock-table-scroll">
        <table class="stock-table">
          <thead>
            <tr>
              <th scope="col" class="col-name">الصنف</th>

              ${showSize ? '<th scope="col" class="col-size">الحجم (مل)</th>' : ''}
              ${managerAccess ? '<th scope="col" class="col-cost">التكلفة</th>' : ''}
              <th scope="col" class="col-price">سعر البيع</th>
              <th scope="col" class="col-qty">الرصيد</th>
              <th scope="col" class="col-expiry">الصلاحية</th>
              <th scope="col" class="col-status">الحالة</th>
              <th scope="col" class="stock-actions-cell col-actions">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            ${products.map(product => {
              const status = getStockStatus(product.stock_qty, product.min_qty);

              return `
                <tr data-product-row="${escapeHtml(product.id)}">
                  <td class="stock-product-cell">
                    ${renderProductIdentity(product)}
                  </td>

                  ${showSize ? `<td class="stock-numeric">${product.size_ml == null ? '—' : formatNumber(product.size_ml)}</td>` : ''}
                  ${managerAccess ? `
                    <td class="stock-numeric">${formatMoney(numberValue(product.avg_cost) > 0 ? product.avg_cost : product.cost_per_unit)}</td>
                  ` : ''}
                  <td class="stock-numeric">${formatMoney(product.sale_price)}</td>
                  <td class="stock-numeric">
                    ${formatNumber(product.stock_qty)} ${escapeHtml(product.unit || '')}
                  </td>
                  <td class="stock-numeric">
                    ${product.expiry_date ? escapeHtml(product.expiry_date) : '—'}
                  </td>
                  <td>
                    <span class="stock-status ${status.key}">${status.label}</span>
                  </td>
                  <td class="stock-actions-cell">
                    <button
                      type="button"
                      class="stock-row-adjust"
                      data-stock-action="adjust"
                      data-product-id="${escapeHtml(product.id)}"
                    >جرد/تعديل</button>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>

      <div class="stock-mobile-list">
        ${products.map(product => {
          const status = getStockStatus(product.stock_qty, product.min_qty);

          return `
            <article class="stock-mobile-card" data-product-card="${escapeHtml(product.id)}">
              <div class="stock-mobile-card-head">
                <div class="stock-mobile-card-title">
                  ${renderProductIdentity(product)}
                </div>
                <span class="stock-status ${status.key}">${status.label}</span>
              </div>

              <div class="stock-mobile-card-stats">
                ${showSize ? `<div class="stock-mobile-stat">
                  <span>الحجم (مل)</span>
                  <strong class="stock-numeric">${product.size_ml == null ? '—' : formatNumber(product.size_ml)}</strong>
                </div>` : ''}
                <div class="stock-mobile-stat">
                  <span>سعر البيع</span>
                  <strong class="stock-numeric">${formatMoney(product.sale_price)}</strong>
                </div>
                ${managerAccess ? `
                  <div class="stock-mobile-stat">
                    <span>التكلفة</span>
                    <strong class="stock-numeric">${formatMoney(product.avg_cost ?? product.cost_per_unit)}</strong>
                  </div>
                ` : ''}
                <div class="stock-mobile-stat">
                  <span>الرصيد</span>
                  <strong class="stock-numeric">${formatNumber(product.stock_qty)} ${escapeHtml(product.unit || '')}</strong>
                </div>
                <div class="stock-mobile-stat">
                  <span>الصلاحية</span>
                  <strong class="stock-numeric">${product.expiry_date ? escapeHtml(product.expiry_date) : '—'}</strong>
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
                <button
                  type="button"
                  class="stock-mobile-open"
                  data-stock-action="tester"
                  data-product-id="${escapeHtml(product.id)}"
                >تستر</button>
                <button
                  type="button"
                  class="stock-mobile-open"
                  data-stock-action="stock-in"
                  data-product-id="${escapeHtml(product.id)}"
                >استلام بضاعة</button>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    </section>
  `;
}

function renderMaterials(products) {
  const materials = products.filter(product =>
    ['oil', 'bottle', 'supply'].includes(product.kind)
  );

  if (!materials.length) {
    return '<p class="stock-panel-note">مفيش مواد تركيب مسجلة.</p>';
  }

  function materialType(product) {
    if (product.kind === 'oil') return 'زيت';
    if (product.kind === 'bottle') return 'زجاجة';

    const unit = normalizeArabic(product.unit || '');

    if (
      unit.includes('مل') ||
      unit.includes('لتر') ||
      unit === 'جرام' ||
      unit === 'جرامات'
    ) {
      return 'كحول';
    }

    if (
      unit.includes('قطعه') ||
      unit.includes('كيس')
    ) {
      return 'كيس';
    }

    return 'خامات';
  }

  return `
    <div class="stock-table-scroll">
      <table class="stock-table">
        <thead>
          <tr>
            <th scope="col">المادة</th>
            <th scope="col">النوع</th>
            <th scope="col">الوحدة</th>
            <th scope="col">الرصيد</th>
            <th scope="col">الحد الأدنى</th>
            ${managerAccess ? '<th scope="col">التكلفة</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${materials.map(product => `
            <tr data-product-row="${escapeHtml(product.id)}">
              <td>${renderProductIdentity(product)}</td>
              <td>${materialType(product)}</td>
              <td>${escapeHtml(product.unit || '—')}</td>
              <td class="stock-numeric">
                ${formatNumber(product.stock_qty)}
              </td>
              <td class="stock-numeric">
                ${formatNumber(product.min_qty)}
              </td>
              ${managerAccess ? `
                <td class="stock-numeric">
                  ${formatMoney(product.avg_cost ?? product.cost_per_unit)}
                </td>
              ` : ''}
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderExpiring(products) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const in30Days = new Date(today.getTime() + 30 * 24 * 60 * 60 * 1000);

  const items = products
    .filter(product => product.expiry_date)
    .map(product => ({
      product,
      expiry: new Date(`${product.expiry_date}T00:00:00`)
    }))
    .filter(item => !Number.isNaN(item.expiry.getTime()))
    .sort((a, b) => a.expiry.getTime() - b.expiry.getTime());

  if (!items.length) {
    return '<p class="stock-panel-note">مفيش أصناف مسجلة لها صلاحية.</p>';
  }

  return `
    <div class="stock-table-scroll">
      <table class="stock-table">
        <thead>
          <tr>
            <th scope="col">الصنف</th>
            <th scope="col">الرصيد</th>
            <th scope="col">الصلاحية</th>
            <th scope="col">الحالة</th>
          </tr>
        </thead>
        <tbody>
          ${items.map(({ product, expiry }) => {
            let status;

            if (expiry < today) {
              status = { key: 'out', label: 'فاتت' };
            } else if (expiry <= in30Days) {
              status = { key: 'near', label: 'أقرب 30 يوم' };
            } else {
              status = { key: 'ok', label: 'بعد كده' };
            }

            return `
              <tr data-product-row="${escapeHtml(product.id)}">
                <td>${renderProductIdentity(product)}</td>
                <td class="stock-numeric">
                  ${formatNumber(product.stock_qty)} ${escapeHtml(product.unit || '')}
                </td>
                <td class="stock-numeric">${escapeHtml(product.expiry_date)}</td>
                <td>
                  <span class="stock-status ${status.key}">${status.label}</span>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

const MOVEMENT_LABELS = {
  stock_in: 'توريد',
  purchase: 'شراء',
  sale: 'بيع',
  return: 'مرتجع',
  adjustment: 'جرد',
  tester: 'تستر'
};

function movementLabel(type) {
  return MOVEMENT_LABELS[type] || type || 'حركة';
}

function movementFiltersActive() {
  return Boolean(
    movementFilters.type ||
      movementFilters.productId ||
      movementFilters.from ||
      movementFilters.to
  );
}

function filteredMovements() {
  const rows = movementsCache || [];
  const from = movementFilters.from ? new Date(movementFilters.from + 'T00:00:00') : null;
  const to = movementFilters.to ? new Date(movementFilters.to + 'T23:59:59') : null;

  return rows.filter(row => {
    if (movementFilters.type && row.type !== movementFilters.type) return false;

    if (movementFilters.productId && String(row.productId) !== String(movementFilters.productId)) {
      return false;
    }

    if (from || to) {
      const at = row.at ? new Date(row.at) : null;
      if (!at || Number.isNaN(at.getTime())) return false;
      if (from && at < from) return false;
      if (to && at > to) return false;
    }

    return true;
  });
}

function movementsTotals(rows) {
  let incoming = 0;
  let outgoing = 0;

  rows.forEach(row => {
    const qty = Number(row.qty) || 0;
    if (qty > 0) incoming += qty;
    else if (qty < 0) outgoing += Math.abs(qty);
  });

  return {
    incoming: Math.round(incoming * 100) / 100,
    outgoing: Math.round(outgoing * 100) / 100
  };
}

function renderMovementsFilters() {
  const types = Object.keys(MOVEMENT_LABELS);

  const typeOptions = [
    '<option value="">كل الأنواع</option>',
    ...types.map(type => `
      <option value="${escapeHtml(type)}" ${movementFilters.type === type ? 'selected' : ''}>
        ${escapeHtml(MOVEMENT_LABELS[type])}
      </option>
    `)
  ].join('');

  const productOptions = [
    '<option value="">كل الأصناف</option>',
    ...currentProducts.map(product => `
      <option value="${escapeHtml(String(product.id))}" ${String(movementFilters.productId) === String(product.id) ? 'selected' : ''}>
        ${escapeHtml(product.name || '')}
      </option>
    `)
  ].join('');

  return `
    <div class="stock-movements-filters" data-movements-filters>
      <label class="stock-movements-filter">
        <span>النوع</span>
        <select data-mov-filter="type">${typeOptions}</select>
      </label>

      <label class="stock-movements-filter">
        <span>الصنف</span>
        <select data-mov-filter="productId">${productOptions}</select>
      </label>

      <label class="stock-movements-filter">
        <span>من تاريخ</span>
        <input type="date" dir="ltr" data-mov-filter="from" value="${escapeHtml(movementFilters.from)}">
      </label>

      <label class="stock-movements-filter">
        <span>إلى تاريخ</span>
        <input type="date" dir="ltr" data-mov-filter="to" value="${escapeHtml(movementFilters.to)}">
      </label>

      <button type="button" class="stock-secondary stock-movements-reset" data-mov-reset ${movementFiltersActive() ? '' : 'disabled'}>
        مسح الفلتر
      </button>
    </div>
  `;
}

function renderMovementsPanel() {
  if (movementsLoading) {
    return '<p class="stock-panel-note">جاري تحميل الحركة...</p>';
  }

  const all = movementsCache || [];

  if (!all.length) {
    return '<p class="stock-panel-note">مفيش حركة مسجلة على المخزن لسه.</p>';
  }

  const rows = filteredMovements();
  const totals = movementsTotals(rows);
  const shown = rows.slice(0, 200);

  const summary = `
    <div class="stock-movements-summary">
      <div class="stock-movements-total is-in">
        <span>وارد</span>
        <strong class="stock-numeric">${escapeHtml(formatNumber(totals.incoming))}</strong>
      </div>
      <div class="stock-movements-total is-out">
        <span>منصرف</span>
        <strong class="stock-numeric">${escapeHtml(formatNumber(totals.outgoing))}</strong>
      </div>
      <p class="stock-movements-count">
        ${escapeHtml(formatNumber(rows.length))} حركة${movementFiltersActive() ? ' بعد الفلتر' : ''}
      </p>
    </div>
  `;

  if (!rows.length) {
    return `${renderMovementsFilters()}${summary}<p class="stock-panel-note">مفيش حركة مطابقة للفلتر.</p>`;
  }

  return `
    ${renderMovementsFilters()}
    ${summary}
    <div class="stock-table-scroll">
      <table class="stock-table stock-movements-table">
        <thead>
          <tr>
            <th scope="col">الحركة</th>
            <th scope="col">التفاصيل</th>
            <th scope="col">التاريخ</th>
            <th scope="col">الصلاحية</th>
            <th scope="col">المستخدم</th>
          </tr>
        </thead>
        <tbody>
          ${shown.map(row => `
            <tr>
              <td class="col-mov-type">${escapeHtml(movementLabel(row.type))}</td>
              <td class="col-mov-detail">
                ${escapeHtml(row.productName)}
                · ${escapeHtml(formatNumber(row.qty))}
                ${escapeHtml(row.unit || '')}
              </td>
              <td class="stock-numeric col-mov-date">${escapeHtml(formatDate(row.at))}</td>
              <td class="stock-numeric col-mov-expiry">
                ${row.type === 'stock_in' && row.expiry_date
                  ? escapeHtml(row.expiry_date)
                  : '—'}
              </td>
              <td class="col-mov-user">${escapeHtml(row.user_name || '—')}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>

    <div class="stock-mobile-list">
      ${shown.map(row => `
        <article class="stock-mobile-card">
          <div class="stock-mobile-card-head">
            <div class="stock-mobile-card-title">
              ${escapeHtml(row.productName)}
            </div>
            <strong>${escapeHtml(movementLabel(row.type))}</strong>
          </div>

          <div class="stock-mobile-card-stats">
            <div class="stock-mobile-stat">
              <span>الكمية</span>
              <strong class="stock-numeric">
                ${escapeHtml(formatNumber(row.qty))}
                ${escapeHtml(row.unit || '')}
              </strong>
            </div>

            <div class="stock-mobile-stat">
              <span>التاريخ</span>
              <strong class="stock-numeric">${escapeHtml(formatDate(row.at))}</strong>
            </div>

            <div class="stock-mobile-stat">
              <span>الصلاحية</span>
              <strong class="stock-numeric">
                ${row.type === 'stock_in' && row.expiry_date
                  ? escapeHtml(row.expiry_date)
                  : '—'}
              </strong>
            </div>

            <div class="stock-mobile-stat">
              <span>المستخدم</span>
              <strong>${escapeHtml(row.user_name || '—')}</strong>
            </div>
          </div>
        </article>
      `).join('')}
    </div>
  `;
}

function refreshMovementsPanel() {
  const hosts = [];

  if (mountedContainer) {
    hosts.push(...mountedContainer.querySelectorAll('[data-stock-panel="movements"]'));
  }

  hosts.forEach(host => {
    host.innerHTML = renderMovementsPanel();
  });

  if (currentTab === 'movements') {
    syncMovementsFilterInputs();
  }
}

function syncMovementsFilterInputs() {
  if (!mountedContainer) return;

  mountedContainer.querySelectorAll('[data-mov-filter]').forEach(input => {
    const key = input.dataset.movFilter;
    const value = movementFilters[key] || '';
    if (input.value !== value) input.value = value;
  });
}

function renderMovementRow(movement) {
  const qty = numberValue(movement.qty);
  const sign = qty > 0 ? 'in' : 'out';
  const label = movementLabel(movement.type);

  return `
    <li class="stock-movement ${sign}">
      <div class="stock-movement-main">
        <strong>${escapeHtml(label)}</strong>
        <strong class="stock-movement-qty stock-numeric">
          ${qty > 0 ? '+' : ''}${formatNumber(qty)}
        </strong>
      </div>
      <div class="stock-movement-meta">
        <span>${escapeHtml(formatDate(movement.at))}</span>
        ${movement.note
          ? `<span>${escapeHtml(movement.note)}</span>`
          : ''}
        ${movement.type === 'stock_in' && movement.expiry_date
          ? `<span>الصلاحية: ${escapeHtml(movement.expiry_date)}</span>`
          : ''}
      </div>
    </li>
  `;
}

function renderPanelBody(products) {
  if (currentTab === 'balance') return renderBalance(products);
  if (currentTab === 'materials') return renderMaterials(products);
  if (currentTab === 'movements') return renderMovementsPanel();
  if (currentTab === 'expiring') return renderExpiring(products);
  return '';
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
        <strong class="stock-product-name">${escapeHtml(product.name || 'بدون اسم').replace(/ (\S+)$/, '\u00a0$1')}</strong>
        <span class="stock-product-category">${escapeHtml(product.category || 'بدون تصنيف')}${String(product.manufacturer || '').trim() ? ` · ${escapeHtml(product.manufacturer)}` : ''}</span>
      </span>
    </div>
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
        <button type="button" data-stock-action="edit" data-product-id="${id}">
          تعديل صنف
        </button>
        <button type="button" data-stock-action="details" data-product-id="${id}">
          تفاصيل وحركة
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
        <button
          type="button"
          class="stock-row-adjust"
          data-stock-action="adjust"
          data-product-id="${escapeHtml(product.id)}"
        >جرد/تعديل</button>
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
  const host = container.querySelector('[data-stock-panel-content="balance"]');

  if (host) host.innerHTML = renderBalance(visible);

  const count = container.querySelector('[data-stock-count]');
  if (count) count.textContent = formatNumber(visible.length);

  const kpis = container.querySelector('.stock-kpis');
  if (kpis) kpis.outerHTML = renderKpis();
}

function fillPanel(container) {
  const movementsHost = container.querySelector('[data-stock-movements]');
  const stagnantHost = container.querySelector('[data-stock-stagnant]');
  const pricesHost = container.querySelector('[data-stock-prices]');

  if (movementsHost && currentTab === 'movements') movementsHost.innerHTML = renderMovementsPanel();
  if (stagnantHost && currentTab === 'stagnant') stagnantHost.innerHTML = renderStagnantPanel();
  if (pricesHost && currentTab === 'prices') pricesHost.innerHTML = renderPricesPanel();
}

function render(container) {
  const products = getVisibleProducts();
  const categories = renderCategoryOptions();

  const statusCounts = getStatusCounts();
  const shortCount = (statusCounts.out || 0) + (statusCounts.low || 0);
  document.dispatchEvent(new CustomEvent('misk:pagesubtitle', {
    detail: {
      text: `${formatNumber(statusCounts.all || 0)} صنف · ${formatNumber(shortCount)} ناقص`
    }
  }));

  container.innerHTML = `
    <section class="stock-page" aria-label="المخزون">

      ${renderKpis()}

      ${renderTabs()}

      <div data-stock-panel="balance" ${currentTab === 'balance' ? '' : 'hidden'}>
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

          <span class="stock-scan-miss" data-stock-scan-miss role="status" hidden></span>

          <label class="stock-category">
            <span class="stock-visually-hidden">اختيار التصنيف</span>
            <select class="stock-category-select" data-stock-category>
              ${categories}
            </select>
          </label>

          ${stockAccess ? `
            <button type="button" class="stock-add-button" data-stock-add>
              إضافة صنف جديد
            </button>
          ` : ''}

          ${managerAccess ? `
            <button
              type="button"
              class="stock-tool-button"
              data-stock-categories
            >
              إدارة التصنيفات
            </button>
          ` : ''}

          <button type="button" class="stock-tool-button" data-stock-inactive>
            المعطّلة
          </button>

          <button type="button" class="stock-tool-button" data-stock-print-prices>
            طباعة قائمة الأسعار (A4)
          </button>
        </div>

        <div data-stock-panel-content="balance">${renderBalance(products)}</div>
      </div>

      <section data-stock-panel="materials" ${currentTab === 'materials' ? '' : 'hidden'}>
        ${renderMaterials(products)}
      </section>

      <section
        data-stock-panel="movements"
        ${currentTab === 'movements' ? '' : 'hidden'}
        aria-label="سجل حركة المخزن"
      >
        ${renderMovementsPanel()}
      </section>

      <section data-stock-panel="expiring" ${currentTab === 'expiring' ? '' : 'hidden'}>
        ${renderExpiring(products)}
      </section>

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

  /* [البند ١٣] الباركود اللي بيتكتب في خانة البحث: Enter بكود صنف بيختار الصف ويفتح الجرد */
  search.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;

    const code = search.value.trim();

    if (!code) return;

    const product = (currentProducts || []).find(
      item => String(item.barcode || '') === code
    );

    if (!product) return;

    event.preventDefault();
    clearScanMiss();
    selectStockRow(product.id);
    openProductDetails(product, 'adjust').then(() => {
      focusAdjustQty(0);
    });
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

function categoryPanelMarkup(categories) {
  return `
    <div class="stock-drawer-backdrop" data-stock-backdrop></div>

    <aside
      class="stock-drawer"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="إدارة التصنيفات"
      tabindex="-1"
      data-stock-drawer
      data-stock-category-panel
    >
      <header class="stock-drawer-head">
        <div class="stock-drawer-heading">
          <h2>إدارة التصنيفات</h2>
        </div>

        <button
          type="button"
          class="stock-drawer-close"
          data-stock-close
          aria-label="إغلاق"
        >×</button>
      </header>

      <div class="stock-drawer-body">

        <form data-stock-category-add-form>
          <input
            type="text"
            name="name"
            maxlength="80"
            required
            aria-label="اسم التصنيف"
          >

          <button
            type="submit"
            class="stock-tool-button"
            data-stock-category-add
          >إضافة</button>
        </form>

        <ul class="stock-movements-list" data-stock-category-list>
          ${categories.map(category => `
            <li
              class="stock-movement"
              data-stock-category-id="${Number(category.id)}"
            >
              <div class="stock-movement-main">
                <strong>${escapeHtml(category.name)}</strong>
                <span class="stock-movement-qty">
                  ${formatNumber(category.product_count)}
                </span>
              </div>

              <div class="stock-movement-meta">
                <button
                  type="button"
                  class="stock-tool-button"
                  data-stock-category-rename="${Number(category.id)}"
                >تعديل</button>

                <button
                  type="button"
                  class="stock-tool-button"
                  data-stock-category-delete="${Number(category.id)}"
                >حذف</button>
              </div>
            </li>
          `).join('')}
        </ul>

      </div>
    </aside>
  `;
}

async function listCategories() {
  const response = await fetch('/api/categories', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store'
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || 'تعذّر تحميل التصنيفات.');
  }

  if (!Array.isArray(data.categories)) {
    throw new Error('استجابة التصنيفات غير صالحة.');
  }

  return data.categories;
}

async function openCategoriesDialog() {
  if (!mountedContainer || !managerAccess) return;

  const host = mountedContainer.querySelector(
    '[data-stock-drawer-host]'
  );

  if (!host) return;

  try {
    const categories = await listCategories();

    if (!mountedContainer || !host.isConnected) return;

    host.innerHTML = categoryPanelMarkup(categories);

    const drawer = host.querySelector('[data-stock-drawer]');
    const backdrop = host.querySelector('[data-stock-backdrop]');

    requestAnimationFrame(() => {
      if (!drawer || !host.contains(drawer)) return;

      backdrop?.classList.add('is-open');
      drawer.classList.add('is-open');
      drawer.focus();
    });

  } catch (error) {
    console.error('Misk categories:', error);
    alert('تعذّر تحميل التصنيفات.');
  }
}

async function addCategory(event) {
  event.preventDefault();

  const form = event.target;
  const input = form.elements.namedItem('name');
  const name = input.value.trim();

  if (!name) return;

  const response = await fetch('/api/categories', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({ name })
  });

  const data = await response.json();

  if (!response.ok) {
    alert(
      data.error === 'category_exists'
        ? 'التصنيف موجود بالفعل.'
        : 'تعذّرت إضافة التصنيف.'
    );
    return;
  }

  await refreshCategoriesDialog();
}

async function renameCategory(id) {
  const row = mountedContainer?.querySelector(
    `[data-stock-category-id="${id}"]`
  );

  const currentName = row?.querySelector('strong')?.textContent;

  if (!currentName) return;

  const name = prompt('اسم التصنيف', currentName);

  if (name === null) return;

  const trimmed = name.trim();

  if (!trimmed || trimmed === currentName) return;

  const response = await fetch(`/api/categories/${id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({ name: trimmed })
  });

  const data = await response.json();

  if (!response.ok) {
    alert(
      data.error === 'category_exists'
        ? 'التصنيف موجود بالفعل.'
        : 'تعذّر تعديل التصنيف.'
    );
    return;
  }

  await refreshCategoriesDialog();
  await refresh(mountedContainer);
}

async function deleteCategory(id) {
  const confirmed = confirm('حذف التصنيف؟');

  if (!confirmed) return;

  const response = await fetch(`/api/categories/${id}`, {
    method: 'DELETE',
    headers: { Accept: 'application/json' }
  });

  const data = await response.json();

  if (response.status === 409 &&
      data.error === 'category_in_use') {
    alert(
      `لا يمكن حذف التصنيف. عدد الأصناف المستخدمة له: ${formatNumber(data.count)}`
    );
    return;
  }

  if (!response.ok) {
    alert('تعذّر حذف التصنيف.');
    return;
  }

  await refreshCategoriesDialog();
  await refresh(mountedContainer);
}

async function refreshCategoriesDialog() {
  const host = mountedContainer?.querySelector(
    '[data-stock-drawer-host]'
  );

  if (!host) return;

  const categories = await listCategories();

  if (!mountedContainer || !host.isConnected) return;

  host.innerHTML = categoryPanelMarkup(categories);

  const drawer = host.querySelector('[data-stock-drawer]');
  const backdrop = host.querySelector('[data-stock-backdrop]');

  requestAnimationFrame(() => {
    if (!drawer || !host.contains(drawer)) return;

    backdrop?.classList.add('is-open');
    drawer.classList.add('is-open');
    drawer.focus();
  });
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
        <button
        type="button"
        class="stock-drawer-edit"
        data-stock-action="edit"
        data-product-id="${escapeHtml(product.id)}"
      >تعديل صنف</button>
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

            <p class="stock-adjust-preview" data-stock-adjust-preview aria-live="polite"></p>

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
                placeholder="مثال: جرد أسبوعي - فرق 2 قطعة"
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
    previousFocus.focus({ preventScroll: true });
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

  const keepScrollY = window.scrollY;

  requestAnimationFrame(() => {
    if (!drawer || !host.contains(drawer)) return;

    backdrop.classList.add('is-open');
    drawer.classList.add('is-open');
    drawer.focus({ preventScroll: true });

    if (window.scrollY !== keepScrollY) {
      window.scrollTo({ top: keepScrollY, left: window.scrollX });
    }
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

  form.dataset.currentQty = String(product.stock_qty);

  const qtyField = form.querySelector('[data-field="new-qty"]');
  qtyField?.addEventListener('input', updateAdjustPreview);

  updateAdjustPreview();

  form.addEventListener('submit', event => {
    saveAdjustment(event, product, form);
  });
}

function adjustmentErrorMessage(code, status) {
  const messages = {
    reason_required: 'السبب مطلوب (3 أحرف على الأقل).',
    no_change: 'الرصيد زي ما هو — مفيش تغيير يتسجل.',
    invalid_adjust: 'قيمة الرصيد غير صحيحة.',
    not_found: 'الصنف مش موجود.'
  };

  return messages[code] || `تعذّر حفظ التعديل (${status}).`;
}


/* ── بند ١٣: المسح يختار السطر ويوريك الحالي ← الجديد، والحالة بتفضل بعد الحفظ ── */

let scanBuffer = '';
let scanTimer = null;
const SCAN_IDLE_MS = 120;

function clearScanMiss() {
  const miss = mountedContainer?.querySelector('[data-stock-scan-miss]');
  if (!miss) return;
  miss.hidden = true;
  miss.textContent = '';
}

function showScanMiss() {
  const miss = mountedContainer?.querySelector('[data-stock-scan-miss]');
  if (!miss) return;
  miss.textContent = 'مفيش صنف بالباركود ده';
  miss.hidden = false;
}

function selectStockRow(productId) {
  const container = mountedContainer;
  if (!container) return;

  container.querySelectorAll('[data-product-row].is-selected, [data-product-card].is-selected')
    .forEach(el => {
      el.classList.remove('is-selected');
      el.removeAttribute('aria-selected');
    });

  const safeId = String(productId).replace(/["\\]/g, '\\$&');
  const row = container.querySelector(
    `[data-product-row="${safeId}"], [data-product-card="${safeId}"]`
  );

  if (!row) return;

  row.classList.add('is-selected');
  row.setAttribute('aria-selected', 'true');

  /* السكرول جوه جدول المخزون بس — الصفحة ما تتحركش لما السطر يتحدد */
  const wrap = row.closest('[data-stock-scroll], .stock-table-wrap, .stock-table-scroll');

  if (wrap && wrap !== document.scrollingElement) {
    const wrapBox = wrap.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();

    if (rowBox.top < wrapBox.top || rowBox.bottom > wrapBox.bottom) {
      wrap.scrollTop += rowBox.top - wrapBox.top - (wrapBox.height - rowBox.height) / 2;
    }
  }
}

function updateAdjustPreview() {
  const form = mountedContainer?.querySelector('[data-stock-adjust-form]');
  if (!form) return;

  const box = form.querySelector('[data-stock-adjust-preview]');
  if (!box) return;

  const current = numberValue(form.dataset.currentQty);
  const input = form.querySelector('[data-field="new-qty"]');
  const next = input ? parseNum(input.value) : NaN;

  const currentText = `<bdi class="stock-numeric">${escapeHtml(formatNumber(current))}</bdi>`;

  if (!Number.isFinite(next)) {
    box.innerHTML = `الحالي ${currentText}`;
    return;
  }

  const nextText = `<bdi class="stock-numeric">${escapeHtml(formatNumber(next))}</bdi>`;
  const same = next === current
    ? '<span class="stock-adjust-same">نفس الرصيد</span>'
    : '';

  box.innerHTML = `الحالي ${currentText} <span class="stock-adjust-arrow" aria-hidden="true">←</span> الجديد ${nextText} ${same}`;
}


function focusAdjustQty(attempt) {
  const form = mountedContainer?.querySelector('[data-stock-adjust-form]');
  const input = form?.querySelector('[data-field="new-qty"]');

  // الدروّار بينادي drawer.focus() جوه requestAnimationFrame بعد الفتح،
  // فلو ركّزنا على الخانة فورًا التركيز بيترجع للدروّار. بنستنى دورة إطار
  // وبعدها بنركّز، وبنأكد تاني بعد شوية لو حاجة أخدت التركيز.
  if (input) {
    requestAnimationFrame(() => {
      input.focus({ preventScroll: true });
      if (typeof input.select === 'function') input.select();
      updateAdjustPreview();

      setTimeout(() => {
        if (document.activeElement !== input && input.isConnected) {
          input.focus({ preventScroll: true });
          if (typeof input.select === 'function') input.select();
        }
      }, 180);
    });
    return;
  }

  if (attempt < 12) {
    setTimeout(() => focusAdjustQty(attempt + 1), 50);
  }
}

function flushScanBuffer() {
  const code = scanBuffer.trim();
  scanBuffer = '';

  if (scanTimer) {
    clearTimeout(scanTimer);
    scanTimer = null;
  }

  if (!code) return;

  const product = (currentProducts || []).find(
    item => String(item.barcode || '') === code
  );

  if (!product) {
    showScanMiss();
    return;
  }

  clearScanMiss();
  selectStockRow(product.id);

  openProductDetails(product, 'adjust').then(() => {
    focusAdjustQty(0);
  });
}

function handleStockScanKeydown(event) {
  if (!mountedContainer) return;

  if (event.key === 'Enter') {
    if (scanBuffer) {
      event.preventDefault();
      event.stopPropagation();
      flushScanBuffer();
    }
    return;
  }

  if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;

  const target = event.target;
  if (target && target.matches && target.matches('input, textarea, select, [contenteditable="true"]')) {
    return;
  }

  scanBuffer += event.key;

  if (scanTimer) clearTimeout(scanTimer);
  scanTimer = setTimeout(flushScanBuffer, SCAN_IDLE_MS);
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
    errorElement.textContent = 'السبب مطلوب (3 أحرف على الأقل).';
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
          reason,
          idempotency_key:
            adjustmentIdempotencyKey ??=
              crypto.randomUUID()
        })
      }
    );

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      const code = body?.error || '';
      throw new Error(adjustmentErrorMessage(code, response.status));
    }

    const keepQuery = currentQuery;
    const keepTab = currentTab;
    const keepCategory = currentCategory;
    const keepPageY = window.scrollY;
    const scrollWrap = mountedContainer?.querySelector('.stock-table-scroll');
    const keepTableY = scrollWrap ? scrollWrap.scrollTop : 0;

    await refresh(mountedContainer);
    movementsCache = null;
    adjustmentIdempotencyKey = null;
    closeDrawer();

    currentQuery = keepQuery;
    currentTab = keepTab;
    currentCategory = keepCategory;

    const search = mountedContainer?.querySelector('[data-stock-search]');
    if (search && search.value !== keepQuery) {
      search.value = keepQuery;
      search.dispatchEvent(new Event('input', { bubbles: true }));
    }

    requestAnimationFrame(() => {
      window.scrollTo(0, keepPageY);

      const wrapAfter = mountedContainer?.querySelector('.stock-table-scroll');
      if (wrapAfter) wrapAfter.scrollTop = keepTableY;

      requestAnimationFrame(() => {
        window.scrollTo(0, keepPageY);
      });
    });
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

async function loadAllMovements() {
  if (movementsCache || movementsLoading) return;

  movementsLoading = true;

  if (mountedContainer && currentTab === 'movements') {
    const host = mountedContainer.querySelector(
      '[data-stock-panel="movements"]'
    );

    if (host) {
      host.innerHTML = renderMovementsPanel();
    }
  }

  try {
    const results = await Promise.all(
      currentProducts.map(async product => {
        try {
          const response = await fetch(
            `/api/products/${encodeURIComponent(product.id)}/movements?limit=50`,
            {
              headers: { Accept: 'application/json' },
              cache: 'no-store',
              signal: requestController?.signal
            }
          );

          if (!response.ok) return [];

          const data = await response.json();

          return (Array.isArray(data.movements) ? data.movements : [])
            .map(row => ({
              productId: product.id,
              productName: product.name,
              unit: product.unit,
              type: row.type,
              qty: row.qty,
              at: row.at,
              note: row.note || '',
              expiry_date: row.expiry_date || null,
              user_name: row.user_name || ''
            }));
        } catch (error) {
          if (error.name === 'AbortError') throw error;
          return [];
        }
      })
    );

    if (requestController?.signal.aborted) return;

    movementsCache = results
      .flat()
      .sort(
        (a, b) =>
          new Date(b.at).getTime() - new Date(a.at).getTime()
      );
  } finally {
    movementsLoading = false;

    if (
      mountedContainer &&
      currentTab === 'movements' &&
      !requestController?.signal.aborted
    ) {
      const host = mountedContainer.querySelector(
        '[data-stock-panel="movements"]'
      );

      if (host) {
        host.innerHTML = renderMovementsPanel();
      }
    }
  }
}

async function switchTab(key) {
  if (!mountedContainer) return;

  const validKeys = [
    'balance',
    'materials',
    'movements',
    'expiring'
  ];

  currentTab = validKeys.includes(key) ? key : 'balance';

  mountedContainer.querySelectorAll('[data-stock-tab]').forEach(button => {
    const active = button.dataset.stockTab === currentTab;

    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  });

  const panels = mountedContainer.querySelectorAll('[data-stock-panel]');

  panels.forEach(panel => {
    panel.hidden = panel.dataset.stockPanel !== currentTab;
  });

  const host = mountedContainer.querySelector(
    `[data-stock-panel="${currentTab}"]`
  );

  if (!host) return;

  if (currentTab === 'movements') {
    if (!movementsCache) {
      host.innerHTML = renderMovementsPanel();

      try {
        await loadAllMovements();
      } catch (error) {
        if (error.name !== 'AbortError') {
          console.error('Misk stock movements:', error);
        }
      }
    }

    if (!mountedContainer) return;

    const activeHost = mountedContainer.querySelector(
      '[data-stock-panel="movements"]'
    );

    if (activeHost) {
      activeHost.innerHTML = renderMovementsPanel();
    }

    return;
  }

  if (currentTab === 'balance') {
    host.innerHTML = renderBalance(getVisibleProducts());
    return;
  }

  if (currentTab === 'materials') {
    host.innerHTML = renderMaterials(getVisibleProducts());
    return;
  }

  if (currentTab === 'expiring') {
    host.innerHTML = renderExpiring(getVisibleProducts());
  }
}

async function loadMovements(productId) {
  const response = await fetch(
    `/api/products/${encodeURIComponent(productId)}/movements?limit=50`,
    {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: drawerRequest?.signal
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

function closeTesterDialog() {
  const host = mountedContainer?.querySelector(
    '[data-stock-drawer-host]'
  );

  host?.querySelector('[data-stock-tester-close]')?.remove();
  host?.querySelector('[data-stock-tester-dialog]')?.remove();

  activeTester = null;
}

function openTesterDialog(product) {
  if (!mountedContainer || !product) return;

  closeMenu();
  closeDrawer();
  closeTesterDialog();

  const host = mountedContainer.querySelector(
    '[data-stock-drawer-host]'
  );

  if (!host) return;

  const stockQty = numberValue(product.stock_qty);

  if (stockQty < 1) return;

  activeTester = String(product.id);

  host.innerHTML = `
    <div class="stock-drawer-backdrop" data-stock-tester-close></div>

    <section
      class="stock-drawer"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stock-tester-title"
      tabindex="-1"
      data-stock-tester-dialog
    >
      <header class="stock-drawer-head">
        <div class="stock-drawer-heading">
          <h2 id="stock-tester-title">تسجيل تستر</h2>
          <p>${escapeHtml(product.name || 'بدون اسم')}</p>
        </div>
        <button
          type="button"
          class="stock-drawer-close"
          data-stock-tester-close
          aria-label="إغلاق"
        >×</button>
      </header>

      <div class="stock-drawer-body">
        <div class="stock-detail-stat">
          <span>الرصيد الحالي</span>
          <strong class="stock-numeric">
            ${formatNumber(stockQty)} ${escapeHtml(product.unit || '')}
          </strong>
        </div>

        <form data-stock-tester-form>
          <div class="stock-form-field">
            <label for="stock-tester-qty">الكمية</label>
            <input
              id="stock-tester-qty"
              type="text"
              inputmode="numeric"
              dir="ltr"
              data-stock-tester-qty
              value="1"
              autocomplete="off"
              required
            >
          </div>

          <p class="stock-adjust-error"
            data-stock-tester-error
            role="alert"></p>

          <div class="stock-adjust-actions">
            <button type="submit" class="stock-primary">
              تأكيد
            </button>
            <button
              type="button"
              class="stock-secondary"
              data-stock-tester-close
            >إلغاء</button>
          </div>
        </form>
      </div>
    </section>
  `;

  const dialog = host.querySelector('[data-stock-tester-dialog]');
  const input = host.querySelector('[data-stock-tester-qty]');

  requestAnimationFrame(() => {
    if (!dialog?.isConnected) return;

    dialog.classList.add('is-open');
    dialog.focus();
    input?.focus();
    input?.select();
  });
}

async function saveTester(event) {
  event.preventDefault();

  const form = event.target.closest('[data-stock-tester-form]');
  if (!form || form.dataset.busy === '1') return;

  const product = productById(activeTester);
  if (!product) return;

  const input = form.querySelector('[data-stock-tester-qty]');
  const errorBox = form.querySelector('[data-stock-tester-error]');
  const submitButton = form.querySelector('[type="submit"]');

  const qty = parseNum(input.value);
  const available = numberValue(product.stock_qty);

  errorBox.textContent = '';

  if (
    !Number.isFinite(qty) ||
    !Number.isInteger(qty) ||
    qty < 1 ||
    qty > available
  ) {
    errorBox.textContent = `الكمية لازم تكون رقم صحيح من 1 إلى ${formatNumber(available)}.`;
    input.focus();
    return;
  }

  if (!form.dataset.idempotencyKey) {
    form.dataset.idempotencyKey = crypto.randomUUID();
  }

  form.dataset.busy = '1';
  submitButton.disabled = true;
  submitButton.textContent = 'جاري الحفظ...';

  try {
    const response = await fetch('/api/stock/testers', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        product_id: product.id,
        qty,
        idempotency_key: form.dataset.idempotencyKey
      })
    });

    const body = await response.json().catch(() => null);

    if (!response.ok || !body) {
      throw new Error(
        body?.message ||
        body?.error ||
        `تعذّر تسجيل التستر (${response.status}).`
      );
    }

    product.stock_qty = body.stock_qty;

    delete form.dataset.idempotencyKey;

    closeTesterDialog();

    movementsCache = null;

    if (mountedContainer) {
      renderResults(mountedContainer);

      if (currentTab === 'balance') {
        const host = mountedContainer.querySelector(
          '[data-stock-panel-content="balance"]'
        );

        if (host) host.innerHTML = renderBalance(currentProducts);
      }

      let feedback = mountedContainer.querySelector(
        '[data-stock-feedback]'
      );

      if (!feedback) {
        feedback = document.createElement('p');
        feedback.className = 'stock-panel-note';
        feedback.dataset.stockFeedback = '';
        feedback.setAttribute('role', 'status');

        const page = mountedContainer.querySelector('.stock-page');
        page?.prepend(feedback);
      }

      if (feedback) feedback.textContent = 'تم تسجيل التستر';
    }
  } catch (error) {
    errorBox.textContent = error.message || 'تعذّر تسجيل التستر.';
    form.dataset.busy = '0';
    submitButton.disabled = false;
    submitButton.textContent = 'تأكيد';
  }
}

function attachEvents(container) {
  if (stockEventHandlers) {
    detachEvents(container);
  }

  const handleClick = event => {
    if (event.target.closest('[data-mov-reset]')) {
      movementFilters = { type: '', productId: '', from: '', to: '' };
      refreshMovementsPanel();
      return;
    }

    const tab = event.target.closest('[data-stock-tab]');

    if (tab) {
      switchTab(tab.dataset.stockTab);
      return;
    }

    if (event.target.closest('[data-stock-categories]')) {
      openCategoriesDialog();
      return;
    }

    const renameButton = event.target.closest(
      '[data-stock-category-rename]'
    );

    if (renameButton) {
      renameCategory(renameButton.dataset.stockCategoryRename);
      return;
    }

    const deleteButton = event.target.closest(
      '[data-stock-category-delete]'
    );

    if (deleteButton) {
      deleteCategory(deleteButton.dataset.stockCategoryDelete);
      return;
    }

    if (event.target.closest('[data-stock-print]')) {
      window.print();
      return;
    }

  if (event.target.closest('[data-stock-print-prices]')) {
    const printable = currentProducts.filter(product =>
      product.active !== 0 && product.active !== false
    );

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      alert('اسمح بفتح النوافذ المنبثقة لطباعة قائمة الأسعار.');
      return;
    }

    printWindow.document.write(`
      <!doctype html>
      <html dir="rtl" lang="ar">
      <head>
        <meta charset="utf-8">
        <title>قائمة الأسعار</title>
        <style>
          @page { size: A4; margin: 12mm; }
          body { font-family: Tahoma, Arial, sans-serif; padding: 24px; }
          h1 { font-size: 18px; margin: 0 0 16px; }
          table { width: 100%; border-collapse: collapse; font-size: 13px; }
          th, td { border: 1px solid #ccc; padding: 8px 10px; text-align: right; }
          th { background: #f4f4f4; }
        </style>
      </head>
      <body>
        <h1>قائمة الأسعار</h1>
        ${(() => {
          const hasWholesale = printable.some(p => Number(p.wholesale_price) > 0);
          return `
            <table>
              <thead>
                <tr>
                  <th>الصنف</th>
                  <th>الحجم</th>
                  <th>سعر البيع</th>
                  ${hasWholesale ? '<th>سعر الجملة</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${printable.map(product => `
                  <tr>
                    <td>${escapeHtml(product.name)}</td>
                    <td>${product.size_ml == null ? '—' : `<bdi dir="ltr">${formatNumber(product.size_ml)}</bdi>`}</td>
                    <td><bdi dir="ltr">${formatMoney(product.sale_price)}</bdi></td>
                    ${hasWholesale ? `<td><bdi dir="ltr">${Number(product.wholesale_price) > 0 ? formatMoney(product.wholesale_price) : '—'}</bdi></td>` : ''}
                  </tr>
                `).join('')}
              </tbody>
            </table>
          `;
        })()}
      </body>
      </html>
    `);

    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
    return;
  }

  if (event.target.closest('[data-stock-inactive]')) {
    const inactive = currentProducts.filter(product =>
      product.active === 0 || product.active === false
    );

    currentQuery = '';
    currentCategory = 'all';

    const search = mountedContainer &&
      mountedContainer.querySelector('[data-stock-search]');

    if (search) search.value = '';

    const panel = mountedContainer &&
      mountedContainer.querySelector('[data-stock-panel-content="balance"]');

    if (panel) {
      panel.innerHTML = inactive.length
        ? renderBalance(inactive)
        : '<p class="stock-panel-note">مفيش أصناف معطّلة.</p>';
    }

    return;
  }

    const kpi = event.target.closest('[data-stock-kpi]');

    if (kpi) {
      currentFilter = kpi.dataset.stockKpi;
      renderResults(container);
      return;
    }

    const menuTrigger = event.target.closest(
      '[data-stock-menu-trigger]'
    );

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

      if (actionType === 'edit') {
        window.ProductForm.open(product);
        return;
      }

      if (actionType === 'tester') {
        openTesterDialog(product);
        return;
      }

      if (actionType === 'stock-in') {
        openStockInDialog({
          product,
          currency: currentCurrency,
          onSaved: async () => {
            await refresh(container);
            movementsCache = null;
          }
        }).catch(error => {
          console.error('Misk stock-in:', error);
        });

        return;
      }

      openProductDetails(
        product,
        actionType === 'adjust' ? 'adjust' : 'details'
      );

      return;
    }

    if (event.target.closest('[data-stock-add]')) {
      window.ProductForm.open(null);
      return;
    }

    if (
      event.target.closest('[data-stock-close]') ||
      event.target.closest('[data-stock-backdrop]')
    ) {
      closeDrawer();
      return;
    }

    if (event.target.closest('[data-stock-tester-close]')) {
      closeTesterDialog();
    }
  };

  const handleSubmit = event => {
    if (event.target.matches('[data-stock-tester-form]')) {
      saveTester(event);
      return;
    }

    if (event.target.matches('[data-stock-category-add-form]')) {
      addCategory(event);
    }
  };

  const handleMovementFilterChange = event => {
    const input = event.target.closest('[data-mov-filter]');

    if (!input) return;

    const key = input.dataset.movFilter;

    if (!(key in movementFilters)) return;

    movementFilters = { ...movementFilters, [key]: input.value || '' };
    refreshMovementsPanel();
  };

  stockEventHandlers = {
    container,
    handleClick,
    handleSubmit,
    handleMovementFilterChange
  };

  container.addEventListener('click', handleClick);
  container.addEventListener('submit', handleSubmit);
  container.addEventListener('change', handleMovementFilterChange);

  document.addEventListener('pointerdown', handleDocumentPointerDown);
  document.addEventListener('keydown', handleDocumentKeyDown);
  document.addEventListener('keydown', handleStockScanKeydown, true);
}

function detachEvents(container) {
  const handlers = stockEventHandlers;

  if (handlers) {
    const target = handlers.container;

    target.removeEventListener('click', handlers.handleClick);
    target.removeEventListener('submit', handlers.handleSubmit);

    if (handlers.handleMovementFilterChange) {
      target.removeEventListener('change', handlers.handleMovementFilterChange);
    }

    stockEventHandlers = null;
  } else if (container) {
  }

  document.removeEventListener(
    'pointerdown',
    handleDocumentPointerDown
  );

  document.removeEventListener(
    'keydown',
    handleDocumentKeyDown
  );

  document.removeEventListener(
    'keydown',
    handleStockScanKeydown,
    true
  );
}

export async function mount(container, state) {
  if (!container) return;

  if (requestController) {
    requestController.abort();
  }

  if (mountedContainer) {
    detachEvents(mountedContainer);
    closeDrawer();
    closeTesterDialog();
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
    stockAccess = Boolean(await Promise.resolve(hasPermission('stock')));

    let data = state;

    if (!data) {
      const response = await fetch('/api/state', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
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

    currentProducts = Array.isArray(data.products)
      ? data.products
      : [];

    currentCurrency = data.settings?.currency || '';

    currentFilter = 'all';
    currentQuery = '';
    currentCategory = 'all';
    currentTab = 'balance';

    movementsCache = null;
    movementsLoading = false;

    render(container);

    if (
      controller.signal.aborted ||
      mountedContainer !== container
    ) {
      return;
    }

    attachEvents(container);

  } catch (error) {
    if (error.name === 'AbortError') return;

    console.error('Misk stock:', error);

    if (
      controller.signal.aborted ||
      mountedContainer !== container
    ) {
      return;
    }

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

export function unmount() {
  if (mountedContainer) {
    detachEvents(mountedContainer);
  }

  requestController?.abort();
  requestController = null;

  drawerRequest?.abort();
  drawerRequest = null;

  closeDrawer();
  closeTesterDialog();
  closeMenu();

  mountedContainer = null;
  currentProducts = [];
  currentCurrency = '';
  currentFilter = 'all';
  currentQuery = '';
  currentCategory = 'all';
  currentTab = 'balance';
  movementsCache = null;
  movementsLoading = false;
  currentState = null;
  managerAccess = false;
  activeDrawer = null;
  activeMenu = null;
  activeTester = null;
  previousFocus = null;
}

