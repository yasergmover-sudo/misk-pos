import { toArabicDigits } from '/js/number-input.js';
import { openInvoice } from '/js/invoice.js';
'use strict';

import { isManager } from '../js/role.js';

let requestController = null;
let mountedContainer = null;

const numberFormatter = new Intl.NumberFormat('ar-EG', {
  maximumFractionDigits: 2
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

function numeric(value) {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
}

function formatNumber(value) {
  return numberFormatter.format(numeric(value));
}

function formatMoney(value, currency) {
  const amount = formatNumber(value);
  return currency
    ? `${amount} ${escapeHtml(currency)}`
    : amount;
}

function formatTime(value) {
  if (!value) return '—';

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return escapeHtml(value);

  return new Intl.DateTimeFormat('ar-EG', {
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}

const ARABIC_MONTHS = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
];

function dayLabel(value, isToday = false) {
  if (typeof value !== 'string') return '';
  if (isToday) return 'النهارده';

  const parts = value.split('-');
  if (parts.length !== 3) return value;

  const toAr = v => String(v).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
  const month = ARABIC_MONTHS[Number(parts[1]) - 1];
  const day = toAr(String(Number(parts[2])));

  return month ? `${day} ${month}` : `${day}/${toAr(parts[1])}`;
}

function sumTodaySales(sales) {
  return sales.reduce((sum, sale) => sum + numeric(sale.total), 0);
}

function inventoryCost(products) {
  return products.reduce((sum, product) => {
    return sum +
      (numeric(product.stock_qty) * numeric(product.cost_per_unit));
  }, 0);
}

function renderKpi({ label, value, note, icon, modifier = '' }) {
  return `
    <article class="dash-kpi ${modifier}">
      <div class="dash-kpi-top">
        <span class="dash-kpi-label">${escapeHtml(label)}</span>
        <span class="ico-tile dash-kpi-icon" aria-hidden="true"><img src="/icons/${icon}.webp" alt="" width="26" height="26"></span>
      </div>
      <strong class="dash-kpi-value display-number">${value}</strong>
      <span class="dash-kpi-note">${escapeHtml(note || '')}</span>
    </article>
  `;
}

let reportSeries = [];

async function loadSeries() {
  try {
    const response = await fetch('/api/reports', { headers: { Accept: 'application/json' } });
    if (!response.ok) return [];
    const payload = await response.json();
    return Array.isArray(payload.by_day) ? payload.by_day : [];
  } catch {
    return [];
  }
}

function renderChart(days, series, todaySales, currency) {
  const map = new Map();
  if (Array.isArray(series)) {
    for (const row of series) {
      const value = Number(row && (row.s !== undefined ? row.s : row.total));
      if (row && row.day && Number.isFinite(value)) map.set(row.day, value);
    }
  }

  const hasValues = [...map.values()].some(value => value > 0);

  if (!days.length || !hasValues) {
    return `
      <div class="dash-empty" role="status">
        مفيش مبيعات مسجلة في الفترة دي.
      </div>
    `;
  }

  const peak = Math.max(...map.values(), 1);

  return `
    <div class="sales-chart" role="img"
      aria-label="مبيعات آخر ${days.length} يومًا">
      <div class="sales-chart-bars">
        ${days.map(day => {
          const value = map.get(day) || 0;
          const height = Math.round((value / peak) * 100);
          const isToday = day === days[days.length - 1];
          return `
            <div class="sales-chart-column ${isToday ? 'is-today' : ''}">
              <div class="sales-chart-track">
                ${value > 0 ? `<span class="sales-chart-bar" style="height:${height}%"></span>` : ''}
              </div>
              <span class="sales-chart-label">${escapeHtml(dayLabel(day, isToday))}</span>
            </div>
          `;
        }).join('')}
      </div>
      <div class="sales-chart-legend">
        <span><i class="legend-dot today"></i> أعلى يوم: ${formatMoney(peak, currency)}</span>
      </div>
    </div>
  `;
}

function renderLowStock(products, currency) {
  const outOfStock = products.filter(product => numeric(product.stock_qty) <= 0);

  if (!outOfStock.length) {
    return `
      <div class="dash-empty">
        لا توجد أصناف رصيدها صفر.
      </div>
    `;
  }

  return `
    <ul class="dash-stock-list">
      ${outOfStock.map(product => `
        <li class="dash-stock-row">
          <div class="dash-stock-product">
            <strong>${escapeHtml(product.name)}</strong>
            <span>${escapeHtml(product.category || product.kind || '—')}</span>
          </div>
          <span class="status low">
            نفد · ${formatNumber(product.stock_qty)}
          </span>
        </li>
      `).join('')}
    </ul>
  `;
}

function renderSales(sales, currency) {
  // رقم فاتورة قصير ومتسلسل جوه اليوم، مشتق من ترتيب created_at — من غير أي تغيير في قاعدة البيانات
  const byTimeAsc = [...sales].sort((a, b) => {
    const aTime = new Date(a.at || 0).getTime();
    const bTime = new Date(b.at || 0).getTime();
    return (Number.isFinite(aTime) ? aTime : 0) -
      (Number.isFinite(bTime) ? bTime : 0);
  });

  const invoiceNo = new Map();
  byTimeAsc.forEach((sale, index) => {
    invoiceNo.set(sale, String(index + 1).padStart(3, '0'));
  });

  const latest = byTimeAsc.slice().reverse().slice(0, 6);

  if (!latest.length) {
    return `
      <div class="dash-empty">
        مفيش مبيعات النهارده.
      </div>
    `;
  }

  return `
    <div class="dash-sales-list">
      ${latest.map(sale => `
        <div class="dash-sale-row" role="button" tabindex="0" data-sale="${escapeHtml(sale.id)}" data-invoice="${escapeHtml(invoiceNo.get(sale) || "")}">
          <div class="dash-sale-meta">
            <strong>فاتورة #${escapeHtml(toArabicDigits(invoiceNo.get(sale) || "001"))}</strong>
            <time>${formatTime(sale.at)}</time>
          </div>
          <strong class="dash-sale-total money">
            ${formatMoney(sale.total, currency)}
          </strong>
        </div>
      `).join('')}
    </div>
  `;
}

let currentCurrency = '';

function renderDashboard(container, state) {
  const settings = state.settings || {};
  const currency = settings.currency || '';
  currentCurrency = currency;
  const products = Array.isArray(state.products) ? state.products : [];
  const sales = Array.isArray(state.sales_today) ? state.sales_today : [];
  const days = Array.isArray(state.days) ? state.days : [];

  const todayNet = numeric(state.totals?.today?.net);
  const monthNet = numeric(state.totals?.month?.net);
  // «مبيعات الشهر» لازم تكون نفس رقم التقارير (إجمالي المبيعات، مش الصافي)
  const monthGross = numeric(state.totals?.month?.s ?? state.totals?.month?.sales ?? state.totals?.month?.gross ?? monthNet);
  const stockValue = inventoryCost(products);
  const zeroStockCount = products.filter(
    product => numeric(product.stock_qty) <= 0
  ).length;
  const todayGross = sumTodaySales(sales);

  const shopName = settings.shop_name || 'ملخص المحل';

  container.innerHTML = `
    <section class="dashboard-page" aria-labelledby="dashboard-title">
      <header class="page-heading dash-heading">
        <div>
          <h1 id="dashboard-title">صباح الخير</h1>
          <p>${escapeHtml(shopName)} · نظرة عامة على حركة المحل</p>
        </div>
      </header>

      <section class="dash-kpis" aria-label="المؤشرات الرئيسية">
        ${isManager() ? renderKpi({
          label: 'صافي النهارده',
          value: formatMoney(todayNet, currency),
          note: 'حسب إجمالي اليوم في الحالة',
          icon: 'money'
        }) : ''}
        ${renderKpi({
          label: 'مبيعات الشهر',
          value: formatMoney(monthGross, currency),
          note: 'إجمالي مبيعات الشهر (نفس رقم التقارير)',
          icon: 'chart'
        })}
        ${isManager() ? renderKpi({
          label: 'قيمة المخزون',
          value: formatMoney(stockValue, currency),
          note: 'الكمية × تكلفة الوحدة',
          icon: 'box'
        }) : ''}
        ${renderKpi({
          label: 'أصناف رصيدها صفر',
          value: formatNumber(zeroStockCount),
          note: 'من بيانات المنتجات الحالية',
          icon: 'warning'
        })}
      </section>

      <section class="dash-panel dash-chart-panel">
        <div class="dash-panel-heading">
          <div>
            <h2>حركة المبيعات</h2>
            <p>آخر ${formatNumber(days.length)} يومًا</p>
          </div>
          <span class="dash-panel-value">
            إجمالي مبيعات اليوم: ${formatMoney(todayGross, currency)}
          </span>
        </div>
        ${renderChart(days, reportSeries, todayGross, currency)}
      </section>

      <div class="dash-lower-grid">
        <section class="dash-panel">
          <div class="dash-panel-heading">
            <div>
              <h2>أصناف رصيدها صفر <span class="dash-count">${formatNumber(zeroStockCount)}</span></h2>
              <p>الأصناف التي تحتاج مراجعة</p>
            </div>
          </div>
          ${renderLowStock(products, currency)}
        </section>

        <section class="dash-panel">
          <div class="dash-panel-heading">
            <div>
              <h2>آخر مبيعات النهارده <span class="dash-count">${formatNumber(sales.length)}</span></h2>
              <p>أحدث العمليات المسجلة</p>
            </div>
          </div>
          ${renderSales(sales, currency)}
        </section>
      </div>
    </section>
  `;
}

export async function mount(container, state) {
  mountedContainer = container;

  if (requestController) {
    requestController.abort();
  }

  requestController = new AbortController();

  container.innerHTML = `
    <div class="dash-loading" role="status" aria-live="polite">
      جاري تحميل بيانات الدفتر...
    </div>
  `;

  if (container.dataset.invoiceBound !== 'true') {
    container.dataset.invoiceBound = 'true';
    const openRow = (row) => openInvoice(row.dataset.sale, {
      invoiceNo: row.dataset.invoice,
      currency: currentCurrency
    });
    container.addEventListener('click', (event) => {
      const row = event.target.closest('[data-sale]');
      if (row) openRow(row);
    });
    container.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const row = event.target.closest('[data-sale]');
      if (!row) return;
      event.preventDefault();
      openRow(row);
    });
  }

  try {
    let currentState = state;

    if (!currentState) {
      const response = await fetch('/api/state', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: requestController.signal
      });

      if (!response.ok) {
        throw new Error(`تعذّر تحميل الحالة (${response.status}).`);
      }

      currentState = await response.json();
    }

    if (mountedContainer !== container || requestController.signal.aborted) {
      return;
    }

    if (!currentState || typeof currentState !== 'object') {
      throw new Error('استجابة /api/state غير صالحة.');
    }

    reportSeries = await loadSeries();

    if (mountedContainer !== container || requestController.signal.aborted) {
      return;
    }

    renderDashboard(container, currentState);
  } catch (error) {
    if (error.name === 'AbortError') return;

    console.error('Misk dashboard:', error);

    if (mountedContainer === container) {
      container.innerHTML = `
        <div class="dash-error" role="alert">
          <strong>تعذّر تحميل بيانات الدفتر.</strong>
          <span>${escapeHtml(error.message || 'خطأ غير معروف')}</span>
          <button type="button" class="dash-retry" data-dash-retry>
            إعادة المحاولة
          </button>
        </div>
      `;

      container.querySelector('[data-dash-retry]')?.addEventListener(
        'click',
        () => mount(container, null),
        { once: true }
      );
    }
  }
}

export function unmount() {
  if (requestController) {
    requestController.abort();
    requestController = null;
  }

  mountedContainer = null;
}
