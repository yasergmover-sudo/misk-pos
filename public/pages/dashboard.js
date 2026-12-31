import { openInvoice } from '/js/invoice.js';
import { money, headline, quantity, digits } from '../js/money.js';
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
      aria-label="مبيعات آخر ${digits(days.length)} يومًا">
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
              <span class="sales-chart-label">${escapeHtml(dayLabel(day))}</span>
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
            <strong>فاتورة #${digits(invoiceNo.get(sale) || "001")}</strong>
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
          value: formatHeadline(todayNet, currency),
          note: 'حسب إجمالي اليوم في الحالة',
          icon: 'money',
          modifier: 'is-primary'
        }) : ''}
        ${renderKpi({
          label: 'مبيعات الشهر',
          value: formatHeadline(monthGross, currency),
          note: 'إجمالي مبيعات الشهر (نفس رقم التقارير)',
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
            <p>آخر ${formatNumber(chartDays.length)} يومًا</p>
          </div>
          <span class="dash-panel-value">
            إجمالي مبيعات اليوم: ${formatMoney(todayGross, currency)}
          </span>
        </div>
        ${renderChart(chartDays, reportSeries, todayGross, currency)}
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
        </div>
        <button type="button" data-shift-action="open">
          فتح الوردية
        </button>
        ${dialogs}
      </section>
    `;
  }

  const expected = numeric(shiftState.expected_cash);

  return `
    <section class="dash-panel dash-shift-panel" data-shift-card
      data-shift-id="${escapeHtml(shift.id)}">
      <div class="dash-panel-heading">
        <div>
          <h2>الوردية الحالية</h2>
          <p>بدأت ${formatTime(shift.opened_at)}</p>
        </div>
        <span class="dash-count">${formatNumber(movements.length)} حركة</span>
      </div>

      <div class="dash-shift-balance">
        <span class="dash-kpi-label">النقدية المتوقعة</span>
        <strong class="dash-shift-amount display-number">
          ${formatMoney(expected, currentCurrency)}
        </strong>
      </div>

      <div class="dash-shift-actions">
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
      const expectedText = card?.querySelector('.dash-kpi-value')?.textContent || '';
      const expected = card?.querySelector('.dash-kpi-value');
      const dialog = container.querySelector(
        '[data-shift-dialog="close"]'
      );
      const expectedNode = dialog?.querySelector('[data-shift-expected]');

      if (expectedNode) expectedNode.textContent = expectedText;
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

    bindShiftEvents(container);

    const shiftState = await fetchCurrentShift().catch(() => null);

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
  if (requestController) {
    requestController.abort();
    requestController = null;
  }

  mountedContainer = null;
}
