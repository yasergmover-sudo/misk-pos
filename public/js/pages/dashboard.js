'use strict';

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

function dayLabel(value) {
  if (typeof value !== 'string') return '';

  const parts = value.split('-');
  if (parts.length !== 3) return value;

  return `${parts[2]}/${parts[1]}`;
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
        <span class="dash-kpi-icon" aria-hidden="true">${icon}</span>
      </div>
      <strong class="dash-kpi-value display-number">${value}</strong>
      <span class="dash-kpi-note">${escapeHtml(note || '')}</span>
    </article>
  `;
}

function renderChart(days, todaySales, currency) {
  const knownDay = days.length ? days[days.length - 1] : null;

  if (!days.length) {
    return `
      <div class="dash-empty">
        لا توجد تواريخ متاحة لعرض الرسم البياني.
      </div>
    `;
  }

  return `
    <div class="sales-chart" role="img"
      aria-label="مبيعات آخر ${days.length} يومًا. قيمة اليوم ${formatNumber(todaySales)} ${escapeHtml(currency || '')}. القيم التاريخية غير متاحة في بيانات الحالة.">
      <div class="sales-chart-bars">
        ${days.map((day, index) => {
          const isToday = day === knownDay;
          const height = isToday && todaySales > 0 ? 100 : 0;

          return `
            <div class="sales-chart-column ${isToday ? 'is-today' : 'is-unknown'}">
              <div class="sales-chart-track">
                ${isToday
                  ? `<span class="sales-chart-bar" style="height:${height}%"></span>`
                  : `<span class="sales-chart-unknown" aria-hidden="true"></span>`
                }
              </div>
              <span class="sales-chart-label">${escapeHtml(dayLabel(day))}</span>
            </div>
          `;
        }).join('')}
      </div>
      <div class="sales-chart-legend">
        <span><i class="legend-dot today"></i> اليوم: ${formatMoney(todaySales, currency)}</span>
        <span><i class="legend-dot unknown"></i> الأيام السابقة: لا توجد قيم يومية في API</span>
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
  const latest = [...sales].sort((a, b) => {
    const aTime = new Date(a.at || 0).getTime();
    const bTime = new Date(b.at || 0).getTime();
    return (Number.isFinite(bTime) ? bTime : 0) -
      (Number.isFinite(aTime) ? aTime : 0);
  }).slice(0, 6);

  if (!latest.length) {
    return `
      <div class="dash-empty">
        لا توجد مبيعات مسجلة اليوم.
      </div>
    `;
  }

  return `
    <div class="dash-sales-list">
      ${latest.map(sale => `
        <div class="dash-sale-row">
          <div class="dash-sale-meta">
            <strong>عملية بيع #${escapeHtml(sale.id)}</strong>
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

function renderDashboard(container, state) {
  const settings = state.settings || {};
  const currency = settings.currency || '';
  const products = Array.isArray(state.products) ? state.products : [];
  const sales = Array.isArray(state.sales_today) ? state.sales_today : [];
  const days = Array.isArray(state.days) ? state.days : [];

  const todayNet = numeric(state.totals?.today?.net);
  const monthNet = numeric(state.totals?.month?.net);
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
        ${renderKpi({
          label: 'صافي النهارده',
          value: formatMoney(todayNet, currency),
          note: 'حسب إجمالي اليوم في الحالة',
          icon: '↗'
        })}
        ${renderKpi({
          label: 'مبيعات الشهر',
          value: formatMoney(monthNet, currency),
          note: 'حسب إجمالي الشهر في الحالة',
          icon: '▥'
        })}
        ${renderKpi({
          label: 'قيمة المخزون',
          value: formatMoney(stockValue, currency),
          note: 'الكمية × تكلفة الوحدة',
          icon: '▤'
        })}
        ${renderKpi({
          label: 'أصناف رصيدها صفر',
          value: formatNumber(zeroStockCount),
          note: 'من بيانات المنتجات الحالية',
          icon: '!'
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
        ${renderChart(days, todayGross, currency)}
      </section>

      <div class="dash-lower-grid">
        <section class="dash-panel">
          <div class="dash-panel-heading">
            <div>
              <h2>أصناف رصيدها صفر</h2>
              <p>الأصناف التي تحتاج مراجعة</p>
            </div>
            <span class="dash-count">${formatNumber(zeroStockCount)}</span>
          </div>
          ${renderLowStock(products, currency)}
        </section>

        <section class="dash-panel">
          <div class="dash-panel-heading">
            <div>
              <h2>آخر مبيعات النهارده</h2>
              <p>أحدث العمليات المسجلة</p>
            </div>
            <span class="dash-count">${formatNumber(sales.length)}</span>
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
