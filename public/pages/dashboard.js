import { openInvoice } from '/js/invoice.js';
import { money, headline, quantity, digits } from '../js/money.js';
import { toArabicDigits } from '../js/number-input.js';
'use strict';

import { isManager } from '../js/role.js';

let requestController = null;
let mountedContainer = null;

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

/* الدرج السالب مش بيتخبى — بنعرضه بالحمرة مع تنبيه، وأوضح لو الفرق كبير */
function drawerAlert(expected) {
  const value = numeric(expected);

  if (!(value < 0)) return null;

  const shortfall = Math.abs(value);

  if (shortfall > 50) {
    return {
      level: 'is-strong',
      text: `الدرج ناقص ${formatMoney(shortfall, currentCurrency)} عن المتوقع — راجع مصاريف ومرتجعات الوردية قبل الإقفال.`
    };
  }

  return {
    level: 'is-soft',
    text: 'الدرج أقل من المتوقع — راجع مصاريف ومرتجعات الوردية.'
  };
}

function numeric(value) {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
}

function formatNumber(value) {
  return quantity(value);
}

function formatMoney(value, currency) {
  const amount = money(value);
  return currency
    ? `${amount} ${escapeHtml(currency)}`
    : amount;
}

function formatHeadline(value, currency) {
  const amount = headline(value);
  return currency
    ? `${amount} ${escapeHtml(currency)}`
    : amount;
}

function formatTime(value) {
  if (!value) return '—';

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return escapeHtml(digits(value));

  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(date);
}

function dayLabel(value) {
  if (typeof value !== 'string') return '';

  const parts = value.split('-');
  if (parts.length !== 3) return digits(value);

  return `${digits(parts[2])}/${digits(parts[1])}`;
}

function sumTodaySales(sales) {
  return sales.reduce((sum, sale) => {
    if (sale.cancelled_at) return sum;
    return sum + numeric(sale.total);
  }, 0);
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

let todayNetFromReport = null;

let autoRefreshing = false;
let autoRefreshTimer = null;
let autoRefreshHandler = null;
let rangeProducts = [];
let rangeTop = [];
let rangeBottom = [];
let prefetchedReport = null;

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
  const activeDays = days.filter(day => (map.get(day) || 0) > 0);

  /* يوم واحد أو يومين بس ⇒ ملخص بدل ١٤ عمود فاضي */
  if (activeDays.length < 3) {
    const last = activeDays[activeDays.length - 1] || days[days.length - 1];
    const value = map.get(last) || 0;

    return `
      <div class="dash-day-summary" role="status">
        <span class="dash-day-summary-label">مبيعات ${escapeHtml(dayLabel(last))}</span>
        <strong class="dash-day-summary-value display-number">${formatMoney(value, currency)}</strong>
        <span class="dash-day-summary-note">${activeDays.length ? 'أرقام اليوم المسجّل بس' : 'مفيش مبيعات مسجّلة'}</span>
      </div>
    `;
  }

  return `
    <div class="sales-chart" role="img"
      aria-label="مبيعات آخر ${digits(days.length)} يومًا">
      <div class="sales-chart-bars" style="--chart-cols:${days.length};--chart-gap:${days.length > 45 ? 1 : days.length > 20 ? 2 : days.length > 10 ? 4 : 7}px">
        ${days.map((day, index) => {
          const value = map.get(day) || 0;
          const height = Math.round((value / peak) * 100);
          const isToday = day === days[days.length - 1];
          return `
            <div class="sales-chart-column ${isToday ? 'is-today' : ''}">
              <div class="sales-chart-track">
                ${value > 0 ? `<span class="sales-chart-bar" style="height:${height}%"></span>` : ''}
              </div>
              <span class="sales-chart-label" data-day-index="${index}">${escapeHtml(dayLabel(day))}</span>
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

/* تسميات الشارت: العدد بيتحسب من العرض المتاح، وأول/آخر تسمية بتتحاذى مع حدود الشارت */
function layoutChartLabels(container) {
  const bars = container.querySelector('.sales-chart-bars');
  if (!bars) return;

  const columns = [...bars.querySelectorAll('.sales-chart-column')];
  if (!columns.length) return;

  const width = bars.clientWidth || 0;
  const maxLabels = Math.max(2, Math.min(6, Math.floor(width / 90)));
  const total = columns.length;
  const step = Math.max(1, Math.ceil((total - 1) / Math.max(1, maxLabels - 1)));

  const keep = new Set([0, total - 1]);
  for (let index = total - 1; index >= 0; index -= step) keep.add(index);

  columns.forEach((column, index) => {
    const label = column.querySelector('.sales-chart-label');
    if (!label) return;

    const show = keep.has(index);
    label.classList.toggle('is-hidden', !show);
    label.classList.toggle('is-edge-start', show && index === 0);
    label.classList.toggle('is-edge-end', show && index === total - 1);
  });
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
            <strong>فاتورة #${digits(invoiceNo.get(sale) || "001")}</strong>
            <time>${formatTime(sale.at)}</time>
          </div>
          <strong class="dash-sale-total money${sale.cancelled_at ? ' is-cancelled' : ''}">
            ${formatMoney(sale.total, currency)}
            ${sale.cancelled_at ? '<span class="dash-sale-cancelled">ملغي</span>' : ''}
          </strong>
        </div>
      `).join('')}
    </div>
  `;
}

let currentCurrency = '';
let currentSettings = {};

/* بيانات المحل والإيصال من الإعدادات — بتروح لصفحة الطباعة */
function currentShopSettings() {
  return {
    shopName: String(currentSettings.shop_name || ''),
    shopPhone: String(currentSettings.shop_phone || ''),
    shopAddress: String(currentSettings.shop_address || ''),
    receiptTitle: String(currentSettings.receipt_title || ''),
    receiptFooter: String(currentSettings.receipt_footer || ''),
    paperSize: String(currentSettings.paper_size || '')
  };
}

/* شريط المدى الزمني — بيقرأ /api/reports?range= ويرجع لليوم لو الـAPI لسه مش فيه */
let activeRange = 'today';

const RANGE_LABELS = [
  { key: 'today', label: 'اليوم' },
  { key: '7', label: '٧ أيام' },
  { key: '30', label: '٣٠ يوم' },
  { key: '90', label: '٩٠ يوم' }
];

function renderRangeBar() {
  return `
    <div class="dash-range" role="group" aria-label="المدى الزمني">
      ${RANGE_LABELS.map(item => `
        <button type="button"
          class="dash-range-btn ${activeRange === item.key ? 'is-active' : ''}"
          data-dash-range="${item.key}"
          aria-pressed="${activeRange === item.key}">
          ${item.label}
        </button>
      `).join('')}
    </div>
  `;
}

function productTotalsFromToday(sales) {
  const map = new Map();

  for (const sale of sales) {
    /* items في /api/state نص وصفي مش مصفوفة — بنتخطاه بدل ما نلف على حروفه */
    if (!Array.isArray(sale.items)) continue;

    for (const item of sale.items) {
      const id = String(item.product_id ?? item.id ?? item.name);
      const current = map.get(id) || {
        name: item.name || '—',
        qty: 0,
        revenue: 0,
        cost: 0
      };

      current.qty += numeric(item.qty);
      current.revenue += numeric(item.total ?? item.price * item.qty);
      current.cost += numeric(item.cost) * numeric(item.qty);
      map.set(id, current);
    }
  }

  return [...map.values()];
}

function renderProductTables(rows, currency, split) {
  const sold = rows.filter(row => row.qty > 0);
  const serverTop = Array.isArray(split?.top) ? split.top : [];
  const serverBottom = Array.isArray(split?.bottom) ? split.bottom : [];
  const fromServer = !!(serverTop.length || serverBottom.length);

  if (!fromServer && !sold.length) {
    return `<div class="dash-empty" role="status">مفيش أصناف اتباعت في الفترة دي.</div>`;
  }

  const sorted = [...sold].sort((a, b) => b.qty - a.qty);
  const top = fromServer ? serverTop : sorted.slice(0, 10);
  const bottom = fromServer ? serverBottom : [...sorted].reverse().slice(0, 10);

  const table = (title, list) => `
    <section class="dash-products-table">
      <h3>${title}</h3>
      <table>
        <thead>
          <tr>
            <th>الصنف</th>
            <th>الكمية</th>
            <th>المبيعات</th>
            <th>ربح إجمالي</th>
          </tr>
        </thead>
        <tbody>
          ${list.map(row => {
            const profit = row.revenue - row.cost;
            const margin = row.revenue > 0 ? Math.round((profit / row.revenue) * 100) : 0;
            return `
              <tr>
                <td class="dash-products-name" data-label="الصنف">${escapeHtml(row.name)}</td>
                <td data-label="الكمية"><bdi dir="ltr">${formatNumber(row.qty)}</bdi></td>
                <td data-label="المبيعات"><bdi dir="ltr">${formatMoney(row.revenue, currency)}</bdi></td>
                <td data-label="ربح إجمالي"><bdi dir="ltr">${formatMoney(profit, currency)}</bdi><span class="dash-products-margin"><bdi dir="ltr">${digits(String(margin))}%</bdi></span></td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </section>
  `;

  return `
    <div class="dash-products-grid">
      ${table('الأكثر مبيعًا', top)}
      ${table('الأقل مبيعًا', bottom)}
    </div>
  `;
}

async function loadRangeReport(range) {
  try {
    const response = await fetch(`/api/reports?range=${encodeURIComponent(range)}`, {
      headers: { Accept: 'application/json' }
    });

    if (!response.ok) return null;

    const payload = await response.json();

    return {
      byDay: Array.isArray(payload.by_day) ? payload.by_day : [],
      todayTotals: payload.today_totals && typeof payload.today_totals === 'object'
        ? { s: numeric(payload.today_totals.s), net: numeric(payload.today_totals.net) }
        : null,
      top: Array.isArray(payload.top_products) ? payload.top_products : null,
      bottom: Array.isArray(payload.bottom_products) ? payload.bottom_products : null
    };
  } catch {
    return null;
  }
}

function renderDashboard(container, state) {
  const settings = state.settings || {};
  const currency = settings.currency || '';
  currentCurrency = currency;
  currentSettings = settings;
  const products = Array.isArray(state.products) ? state.products : [];
  const sales = Array.isArray(state.sales_today) ? state.sales_today : [];
  const days = Array.isArray(state.days) ? state.days : [];
  const chartDays = Array.isArray(reportSeries) && reportSeries.length
    ? reportSeries.map(row => row.day)
    : days;

  const todayNet = numeric(state.totals?.today?.net);
  const monthNet = numeric(state.totals?.month?.net);
  // «مبيعات الشهر» لازم تكون نفس رقم التقارير (إجمالي المبيعات، مش الصافي)
  const monthGross = numeric(state.totals?.month?.s ?? state.totals?.month?.sales ?? state.totals?.month?.gross ?? monthNet);
  const stockValue = inventoryCost(products);
  const zeroStockCount = products.filter(
    product => numeric(product.stock_qty) <= 0
  ).length;
  /* الرقم المعروض لازم يطابق /api/reports (المبيعات ناقص المرتجعات) */
  const todayGross = todayNetFromReport != null
    ? todayNetFromReport
    : (state.totals?.today?.sales != null
      ? numeric(state.totals.today.sales)
      : sumTodaySales(sales));

  const shopName = settings.shop_name || 'ملخص المحل';

  container.innerHTML = `
    <section class="dashboard-page" aria-labelledby="dashboard-title">
      <header class="page-heading dash-heading">
        <div>
          <h1 id="dashboard-title">صباح الخير</h1>
          <p>${escapeHtml(shopName)} · نظرة عامة على حركة المحل</p>
        </div>
        ${renderRangeBar()}
      </header>

      <section class="dash-kpis" aria-label="المؤشرات الرئيسية">
        ${isManager() ? renderKpi({
          label: 'صافي النهارده بعد المصروفات',
          value: formatHeadline(todayNet, currency),
          note: 'ربح إجمالي اليوم − مصروفات اليوم',
          icon: 'money',
          modifier: 'is-primary'
        }) : ''}
        ${renderKpi({
          label: 'مبيعات الشهر',
          value: formatHeadline(monthGross, currency),
          note: 'إجمالي مبيعات الشهر بدون ضريبة',
          icon: 'chart'
        })}
        ${isManager() ? renderKpi({
          label: 'قيمة المخزون',
          value: formatHeadline(stockValue, currency),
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
            <p>${activeRange === 'today' ? 'مبيعات النهارده' : `آخر ${toArabicDigits(Number(activeRange) || chartDays.length)} يوم`}</p>
          </div>
          <span class="dash-panel-value">
            إجمالي مبيعات اليوم: ${formatMoney(todayGross, currency)}
          </span>
        </div>
        ${renderChart(chartDays, reportSeries, todayGross, currency)}
      </section>

      <section class="dash-panel dash-products-panel">
        <div class="dash-panel-heading">
          <div>
            <h2>الأصناف</h2>
            <p>${activeRange === 'today' ? 'مبيعات النهارده' : `آخر ${formatNumber(Number(activeRange) || 0)} يوم`}</p>
          </div>
        </div>
        ${renderProductTables(
          rangeProducts.length
            ? rangeProducts
            : (activeRange === 'today' ? productTotalsFromToday(sales) : []),
          currency,
          { top: rangeTop, bottom: rangeBottom }
        )}
      </section>

      <div data-shift-card-host>
        <section class="dash-panel dash-shift-panel" data-shift-card>
          <div class="dash-panel-heading">
            <h2>الوردية</h2>
            <p>جاري تحميل بيانات الوردية...</p>
          </div>
        </section>
      </div>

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
              <h2>آخر مبيعات النهارده <span class="dash-count">${formatNumber(state?.totals?.today?.count ?? sales.filter(sale => !sale.cancelled_at).length)}</span></h2>
              <p>أحدث العمليات المسجلة</p>
            </div>
          </div>
          ${renderSales(sales, currency)}
        </section>
      </div>

      <dialog data-shift-summary-dialog aria-labelledby="shift-summary-title"></dialog>
    </section>
  `;
}

function renderShiftCard(shiftState) {
  const shift = shiftState?.shift;
  const movements = Array.isArray(shiftState?.movements)
    ? shiftState.movements
    : [];

  const dialogs = `
    <dialog data-shift-dialog="open" aria-labelledby="shift-open-title">
      <form data-shift-form="open" method="dialog">
        <h2 id="shift-open-title">فتح الوردية</h2>
        <label>
          <span>الفكة الافتتاحية</span>
          <input name="opening_float" type="number"
            min="0" step="0.01" required inputmode="decimal">
        </label>
        <button type="submit">فتح الوردية</button>
        <button type="button" data-shift-cancel>إلغاء</button>
      </form>
    </dialog>

    <dialog data-shift-dialog="expense" aria-labelledby="shift-expense-title">
      <form data-shift-form="expense" method="dialog">
        <h2 id="shift-expense-title">مصروف نثري</h2>
        <label>
          <span>المبلغ</span>
          <input name="amount" type="number"
            min="0.01" step="0.01" required inputmode="decimal">
        </label>
        <label>
          <span>السبب</span>
          <input name="reason" type="text" maxlength="300" required>
        </label>
        <button type="submit">تسجيل المصروف</button>
        <button type="button" data-shift-cancel>إلغاء</button>
      </form>
    </dialog>

    <dialog data-shift-dialog="close" aria-labelledby="shift-close-title">
      <form data-shift-form="close" method="dialog">
        <h2 id="shift-close-title">إقفال الوردية</h2>
        <p>النقدية المتوقعة:
          <strong data-shift-expected>—</strong>
        </p>
        <p data-shift-expected-alert class="dash-drawer-alert" role="alert" hidden></p>
        <label>
          <span>النقدية المعدودة</span>
          <input name="counted_cash" type="number"
            min="0" step="0.01" required inputmode="decimal">
        </label>
        <label>
          <span>سبب الفرق عند وجوده</span>
          <input name="close_note" type="text" maxlength="300">
        </label>
        <p data-shift-close-error role="alert" hidden></p>
        <button type="submit">تأكيد الإقفال</button>
        <button type="button" data-shift-cancel>إلغاء</button>
      </form>
    </dialog>
  `;

  if (!shift) {
    return `
      <section class="dash-panel" data-shift-card>
        <div class="dash-panel-heading">
          <div>
            <h2>الوردية</h2>
            <p>مفيش وردية مفتوحة</p>
          </div>
          <button type="button" data-shift-action="last">آخر وردية</button>
        </div>
        <button type="button" data-shift-action="open">
          فتح الوردية
        </button>
        ${dialogs}
      </section>
    `;
  }

  const expected = numeric(shiftState.expected_cash);
  const drawerWarning = drawerAlert(expected);

  return `
    <section class="dash-panel dash-shift-panel" data-shift-card
      data-shift-id="${escapeHtml(shift.id)}"
      data-shift-expected-value="${expected}">
      <div class="dash-panel-heading">
        <div>
          <h2>الوردية الحالية</h2>
          <p>بدأت ${formatTime(shift.opened_at)}</p>
        </div>
        <span class="dash-count">${formatNumber(movements.length)} حركة</span>
      </div>

      <div class="dash-shift-balance ${expected < 0 ? 'is-negative' : ''}">
        <span class="dash-kpi-label">النقدية المتوقعة</span>
        <strong class="dash-shift-amount display-number ${expected < 0 ? 'is-negative' : ''}">
          ${formatMoney(expected, currentCurrency)}
        </strong>
        ${drawerWarning ? `
          <p class="dash-drawer-alert ${drawerWarning.level}" role="alert">
            ${escapeHtml(drawerWarning.text)}
          </p>
        ` : ''}
      </div>

      <div class="dash-shift-actions">
        <button type="button" data-shift-action="last">
          آخر وردية
        </button>
        <button type="button" data-shift-action="expense">
          مصروف نثري
        </button>
        <button type="button" data-shift-action="cash-out">
          سحب نقدي من الدرج
        </button>
        <button type="button" data-shift-action="close">
          إقفال الوردية
        </button>
      </div>
      ${dialogs}
    </section>
  `;
}

async function fetchCurrentShift() {
  const response = await fetch('/api/shifts/current', {
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) {
    throw new Error(`تعذّر تحميل الوردية (${response.status}).`);
  }

  return response.json();
}

async function refreshShiftCard(container) {
  const card = container.querySelector('[data-shift-card]');
  if (!card) return;

  try {
    const state = await fetchCurrentShift();
    if (!container.isConnected) return;

    const wrapper = document.createElement('div');
    wrapper.innerHTML = renderShiftCard(state);
    card.replaceWith(wrapper.firstElementChild);

    const liveShift = state?.shift || null;

    document.dispatchEvent(new CustomEvent('misk:shiftchanged', {
      detail: {
        status: liveShift?.status === 'open' ? 'open' : 'closed',
        opened_at: liveShift?.opened_at || null
      }
    }));
  } catch (error) {
    console.error('Misk shift:', error);
    card.insertAdjacentHTML(
      'beforeend',
      `<p class="dash-error" role="alert">
        تعذّر تحميل بيانات الوردية.
      </p>`
    );
  }
}

function openShiftDialog(container, name) {
  const dialog = container.querySelector(
    `[data-shift-dialog="${name}"]`
  );

  if (dialog && typeof dialog.showModal === 'function') {
    dialog.showModal();
  }
}

function closeShiftDialog(dialog) {
  if (dialog?.open) dialog.close();
}

async function showLastShift(container) {
  const dialog = container.querySelector('[data-shift-summary-dialog]');
  if (!dialog) return;

  try {
    const response = await fetch('/api/shifts/last', {
      headers: { Accept: 'application/json' }
    });

    if (!response.ok) throw new Error(`تعذّر تحميل آخر وردية (${response.status}).`);

    const body = await response.json();

    if (!body.summary) {
      window.alert('مفيش وردية مقفولة لسه.');
      return;
    }

    renderShiftSummary(dialog, body.summary);

    if (typeof dialog.showModal === 'function') dialog.showModal();
  } catch (error) {
    window.alert(error.message || 'تعذّر تحميل آخر وردية.');
  }
}

function renderShiftSummary(dialog, summary) {
  if (!dialog) return;

  const money = value => formatMoney(value, currentCurrency);
  const sales = summary.sales || {};
  const returns = summary.returns || {};
  const expenses = summary.expenses || {};
  const cash = summary.cash || {};
  const components = summary.net_cash_components || {};
  const top = Array.isArray(summary.top_products) ? summary.top_products : [];

  const window = summary.opened_at && summary.closed_at
    ? `مقفولة · من ${formatTime(summary.opened_at)} إلى ${formatTime(summary.closed_at)}`
    : '';

  dialog.innerHTML = `
    <div data-shift-summary>
      <h2 id="shift-summary-title">ملخص آخر وردية مقفولة</h2>
      ${window ? `<p class="shift-summary-window">${window}</p>` : ''}
      <dl class="shift-summary-grid">
        <div><dt>النقدية الافتتاحية</dt><dd>${money(cash.opening_float)}</dd></div>
        <div><dt>مبيعات كاش</dt><dd>${money(summary.cash_sales)}</dd></div>
        <div><dt>تحصيلات تحويل</dt><dd>${money(summary.transfer_collections ?? 0)}</dd></div>
        <div><dt>مبيعات آجل</dt><dd>${money(summary.credit_sales)}</dd></div>
        <div><dt>مبيعات غير كاش</dt><dd>${money(summary.non_cash_sales)}</dd></div>
        <div><dt>إجمالي مبيعات الوردية</dt><dd>${money(sales.total)}</dd></div>
        <div><dt>عدد الفواتير</dt><dd>${formatNumber(sales.count)}</dd></div>
        <div><dt>مرتجعات كاش</dt><dd>${money(components.cash_refunds ?? 0)}</dd></div>
        <div><dt>تحصيلات من ورديات سابقة</dt><dd>${money(components.prior_collections ?? 0)}</dd></div>
        <div><dt>داخل الدرج</dt><dd>${money(components.cash_in_other ?? 0)}</dd></div>
        <div><dt>خارج الدرج</dt><dd>${money(components.cash_out ?? 0)}</dd></div>
        <div><dt>مصروف نثري</dt><dd>${money(components.petty ?? 0)}</dd></div>
        <div><dt>الصافي النقدي</dt><dd>${money(summary.net_cash)}</dd></div>
        <div><dt>الربح</dt><dd>${money(summary.profit)}</dd></div>
        <div><dt>النقدية المتوقعة</dt><dd>${money(cash.expected)}</dd></div>
        <div><dt>النقدية المعدودة</dt><dd>${money(cash.counted)}</dd></div>
        <div><dt>الفرق</dt><dd>${money(cash.difference)}</dd></div>
      </dl>
      <p class="shift-summary-formula">
        الافتتاحية ${money(cash.opening_float)} + الصافي النقدي ${money(summary.net_cash)}
        = المتوقع ${money(summary.expected_cash_calc ?? cash.expected)}
      </p>
      ${top.length ? `
        <ol class="shift-summary-top">
          ${top.map(item => `<li>${escapeHtml(item.name)} — ${formatNumber(item.qty)}</li>`).join('')}
        </ol>
      ` : ''}
      <button type="button" data-shift-cancel>تم</button>
    </div>
  `;
}

async function handleShiftSubmit(event, container) {
  const form = event.target.closest('[data-shift-form]');
  if (!form || !container.contains(form)) return;

  event.preventDefault();

  const kind = form.dataset.shiftForm;
  const data = new FormData(form);
  const card = container.querySelector('[data-shift-card]');
  const shiftId = card?.dataset.shiftId;

  let url = '/api/shifts/open';
  let payload = {};

  if (kind === 'open') {
    payload = {
      opening_float: Number(data.get('opening_float'))
    };
  } else if (kind === 'expense' || kind === 'cash-out') {
    if (!shiftId) return;

    url = `/api/shifts/${encodeURIComponent(shiftId)}/movement`;
    payload = {
      kind: kind === 'expense' ? 'petty_expense' : 'cash_out',
      amount: Number(data.get('amount')),
      reason: String(data.get('reason') || '').trim()
    };
  } else if (kind === 'close') {
    if (!shiftId) return;

    url = `/api/shifts/${encodeURIComponent(shiftId)}/close`;
    payload = {
      counted_cash: Number(data.get('counted_cash')),
      close_note: String(data.get('close_note') || '').trim()
    };
  } else {
    return;
  }

  const submit = form.querySelector('[type="submit"]');
  if (submit) submit.disabled = true;

  const errorNode = form.querySelector('[data-shift-close-error]');
  if (errorNode) {
    errorNode.hidden = true;
    errorNode.textContent = '';
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload)
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (errorNode) {
        errorNode.textContent =
          result.error === 'close_note_required'
            ? `الفرق ${formatMoney(result.difference, currentCurrency)}. اكتب سبب الفرق.`
            : result.error || 'تعذّر تنفيذ العملية.';
        errorNode.hidden = false;
      } else {
        window.alert(result.error || 'تعذّر تنفيذ العملية.');
      }
      return;
    }

    if (kind === 'close' && result.summary) {
      closeShiftDialog(form.closest('dialog'));
      await refreshShiftCard(container);

      const summaryDialog = container.querySelector('[data-shift-summary-dialog]');
      renderShiftSummary(summaryDialog, result.summary);

      if (summaryDialog && typeof summaryDialog.showModal === 'function') {
        summaryDialog.showModal();
      }

      return;
    }

    closeShiftDialog(form.closest('dialog'));
    await refreshShiftCard(container);
  } catch (error) {
    if (errorNode) {
      errorNode.textContent = error.message || 'تعذّر الاتصال بالسيرفر.';
      errorNode.hidden = false;
    } else {
      window.alert(error.message || 'تعذّر الاتصال بالسيرفر.');
    }
  } finally {
    if (submit) submit.disabled = false;
  }
}

function bindShiftEvents(container) {
  if (container.dataset.shiftBound === 'true') return;
  container.dataset.shiftBound = 'true';

  container.addEventListener('click', event => {
    const cancel = event.target.closest('[data-shift-cancel]');
    if (cancel) {
      closeShiftDialog(cancel.closest('dialog'));
      return;
    }

    const actionButton = event.target.closest('[data-shift-action]');
    if (!actionButton || !container.contains(actionButton)) return;

    const action = actionButton.dataset.shiftAction;

    if (action === 'open') {
      openShiftDialog(container, 'open');
    } else if (action === 'last') {
      showLastShift(container);
    } else if (action === 'expense') {
      openShiftDialog(container, 'expense');
    } else if (action === 'cash-out') {
      openShiftDialog(container, 'expense');
      const form = container.querySelector(
        '[data-shift-form="expense"]'
      );
      if (form) {
        form.dataset.shiftForm = 'cash-out';
        form.querySelector('h2').textContent = 'سحب نقدي من الدرج';
      }
    } else if (action === 'close') {
      const card = container.querySelector('[data-shift-card]');
      const expectedRaw = card?.dataset.shiftExpectedValue;
      const expectedText = expectedRaw !== undefined && expectedRaw !== ''
        ? formatMoney(numeric(expectedRaw), currentCurrency)
        : (card?.querySelector('.dash-shift-amount, .dash-kpi-value')?.textContent || '');
      const dialog = container.querySelector(
        '[data-shift-dialog="close"]'
      );
      const expectedNode = dialog?.querySelector('[data-shift-expected]');

      if (expectedNode) expectedNode.textContent = expectedText;

      const alertNode = dialog?.querySelector('[data-shift-expected-alert]');
      const alertInfo = drawerAlert(numeric(expectedRaw));

      if (alertNode) {
        alertNode.hidden = !alertInfo;
        alertNode.textContent = alertInfo ? alertInfo.text : '';
        alertNode.className = `dash-drawer-alert ${alertInfo ? alertInfo.level : ''}`.trim();
      }

      if (expectedNode) {
        expectedNode.classList.toggle('is-negative', numeric(expectedRaw) < 0);
      }
      if (dialog) {
        const countInput = dialog.querySelector('[name="counted_cash"]');
        if (countInput) countInput.value = '';
        openShiftDialog(container, 'close');
      }
    }
  });

  container.addEventListener('submit', event => {
    if (!event.target.matches('[data-shift-form]')) return;
    handleShiftSubmit(event, container);
  });

  container.addEventListener('close', event => {
    if (event.target.matches('[data-shift-dialog="expense"]')) {
      const form = event.target.querySelector('[data-shift-form]');
      if (form) {
        form.dataset.shiftForm = 'expense';
        const title = form.querySelector('h2');
        if (title) title.textContent = 'مصروف نثري';
      }
    }
  }, true);
}

/* التحديث التلقائي: كل ٦٠ ثانية وهو ظاهر بس، وما يقطعش أي شغل مفتوح */
function dashboardBusy() {
  if (document.visibilityState !== 'visible') return true;

  if (document.querySelector('dialog[open]')) return true;

  const active = document.activeElement;

  if (active && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName)) return true;

  return false;
}

function stopAutoRefresh() {
  if (autoRefreshTimer) {
    clearInterval(autoRefreshTimer);
    autoRefreshTimer = null;
  }

  if (autoRefreshHandler) {
    document.removeEventListener('visibilitychange', autoRefreshHandler);
    autoRefreshHandler = null;
  }
}

function startAutoRefresh(container) {
  stopAutoRefresh();

  autoRefreshTimer = setInterval(() => {
    if (dashboardBusy()) return;

    if (mountedContainer !== container) return;

    autoRefreshing = true;
    mount(container, null).finally(() => { autoRefreshing = false; });
  }, 60000);

  autoRefreshHandler = () => {
    if (document.visibilityState !== 'visible') return;
    if (dashboardBusy()) return;
    if (mountedContainer !== container) return;

    autoRefreshing = true;
    mount(container, null).finally(() => { autoRefreshing = false; });
  };

  document.addEventListener('visibilitychange', autoRefreshHandler);
}

export async function mount(container, state) {
  mountedContainer = container;

  startAutoRefresh(container);

  if (requestController) {
    requestController.abort();
  }

  requestController = new AbortController();

  if (!autoRefreshing) {
    container.innerHTML = `
      <div class="dash-loading" role="status" aria-live="polite">
        جاري تحميل بيانات الدفتر...
      </div>
    `;
  }

  if (container.dataset.rangeBound !== 'true') {
    container.dataset.rangeBound = 'true';

    container.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-dash-range]');
      if (!button) return;

      const next = button.dataset.dashRange;

      if (next === activeRange) return;

      activeRange = next;
      rangeProducts = [];
      rangeTop = [];
      rangeBottom = [];

      /* التقرير بيتسحب مرة واحدة وهنا، وmount بياخده بدل ما يطلبه تاني */
      prefetchedReport = await loadRangeReport(next);

      container.dataset.rangeBound = 'false';
      mount(container, null);
    });
  }

  if (container.dataset.invoiceBound !== 'true') {
    container.dataset.invoiceBound = 'true';
    const openRow = (row) => openInvoice(row.dataset.sale, {
      invoiceNo: row.dataset.invoice,
      currency: currentCurrency,
      ...currentShopSettings()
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
    {
      const report = prefetchedReport || await loadRangeReport(activeRange);
      prefetchedReport = null;

      if (report) {
        reportSeries = report.byDay;

        if (report.todayTotals && typeof report.todayTotals.s === 'number') {
          todayNetFromReport = report.todayTotals.s;
        }

        const shape = row => ({
          name: row.name || '—',
          qty: numeric(row.qty),
          revenue: numeric(row.revenue),
          cost: numeric(row.cost)
        });

        rangeTop = (report.top || []).filter(row => numeric(row.qty) > 0).map(shape);
        rangeBottom = (report.bottom || []).filter(row => numeric(row.qty) > 0).map(shape);
        rangeProducts = [...rangeTop, ...rangeBottom];
      }
    }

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

    /* بيانات الشارت بقت من نفس نداء /api/reports اللي فوق — مفيش نداء تاني */
    const shiftResult = await fetchCurrentShift().catch(() => null);

    if (mountedContainer !== container || requestController.signal.aborted) {
      return;
    }

    renderDashboard(container, currentState);
    layoutChartLabels(container);

    bindShiftEvents(container);

    const shiftState = shiftResult;

    if (mountedContainer !== container || requestController.signal.aborted) {
      return;
    }

    const shiftHost = container.querySelector('[data-shift-card-host]');
    if (shiftHost) {
      shiftHost.innerHTML = renderShiftCard(shiftState);
    }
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
  stopAutoRefresh();

  if (requestController) {
    requestController.abort();
    requestController = null;
  }

  mountedContainer = null;
}
