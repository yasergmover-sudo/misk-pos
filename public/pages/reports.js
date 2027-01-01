import { money as moneyText, headline, quantity, digits } from '../js/money.js';
// public/pages/reports.js

let container = null;
let pageState = null;
let allReports = null;
let monthReport = null;
let selectedMonth = '';
let loading = false;
let errorMessage = '';
let controller = null;
let mounted = false;
let requestVersion = 0;



const AR_MONTHS = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];

function monthLabelAr(value) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(value || ''));
  if (!match) return String(value || '');
  const month = AR_MONTHS[Number(match[2]) - 1] || '';
  const toAr = v => String(v);
  return `${month} ${toAr(match[1])}`;
}

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

function number(value) {
  const n = Number(value);
  return headline(Number.isFinite(n) ? n : 0);
}

function money(value) {
  const n = Number(value);
  return moneyText(Number.isFinite(n) ? n : 0);
}

function num(value) {
  return `<bdi class="reports-num" dir="ltr">${number(value)}</bdi>`;
}

function cash(value) {
  return `<bdi class="reports-num" dir="ltr">${money(value)}</bdi>`;
}

const toArDigits = v => String(v);

function formatDay(value) {
  if (!value) return '—';

  const parts = String(value).split('-');
  if (parts.length !== 3) return escapeHTML(value);

  return toArDigits(`${parts[2]}/${parts[1]}`);
}

function formatMonth(value) {
  if (!value) return '—';

  const parts = String(value).split('-');
  if (parts.length !== 2) return escapeHTML(value);

  return toArDigits(`${parts[1]}/${parts[0]}`);
}

function formatTime(value) {
  if (!value) return '—';

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return escapeHTML(value);

  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}

async function getJSON(url, signal) {
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    credentials: 'same-origin',
    signal
  });

  let data = null;

  try {
    data = await response.json();
  } catch {
    throw new Error('استجابة الخادم غير صالحة.');
  }

  if (!response.ok) {
    throw new Error(`تعذّر تحميل بيانات التقارير (${response.status}).`);
  }

  return data;
}

function getCurrency() {
  return pageState?.settings?.currency || 'جنيه';
}

function currencyLabel() {
  return escapeHTML(getCurrency());
}

function renderKPI(title, value, note = '') {
  return `
    <article class="reports-kpi">
      <div class="reports-kpi-title">${escapeHTML(title)}</div>
      <div class="reports-kpi-value">${cash(value)}</div>
      <div class="reports-kpi-note">${note || currencyLabel()}</div>
    </article>
  `;
}

function renderEmpty(message) {
  return `<div class="reports-empty">${escapeHTML(message)}</div>`;
}

function renderBarChart(rows) {
  if (!Array.isArray(rows) || !rows.length) {
    return renderEmpty('لا توجد مبيعات مسجلة خلال الفترة.');
  }

  const max = Math.max(1, ...rows.map(row => Number(row.s) || 0));

  return `
    <div class="reports-chart" role="img" aria-label="مبيعات آخر 14 يوم">
      ${rows.map(row => {
        const sales = Number(row.s) || 0;
        const height = Math.max(3, (sales / max) * 100);

        return `
          <div class="reports-chart-column" title="${escapeHTML(row.day)}: ${money(sales)}">
            <div class="reports-chart-value">${cash(sales)}</div>
            <div class="reports-chart-track">
              <div class="reports-chart-bar" style="height:${height}%"></div>
            </div>
            <div class="reports-chart-label">${escapeHTML(formatDay(row.day))}</div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

/* كل خلية بتاخد اسمها من رأس العمود، عشان على الموبايل الجدول يتحول لكروت
   وكل رقم يبان جنبه اسمه بدل ما القيمة تفضل لوحدها */
function labelCells(rowHtml, headers) {
  let index = 0;

  return String(rowHtml).replace(/<td(?=[\s>])/g, () => {
    const label = headers[index++] ?? '';
    return `<td data-label="${escapeHTML(label)}"`;
  });
}

function renderTable({ title, headers, rows, empty, className = '' }) {
  return `
    <section class="reports-section ${className}">
      <div class="reports-section-head">
        <h2>${escapeHTML(title)}</h2>
      </div>
      ${
        rows.length
          ? `
            <div class="reports-table-wrap">
              <table class="reports-table">
                <thead>
                  <tr>${headers.map(header => `<th>${escapeHTML(header)}</th>`).join('')}</tr>
                </thead>
                <tbody>${rows.map(row => labelCells(row, headers)).join('')}</tbody>
              </table>
            </div>
          `
          : renderEmpty(empty || 'لا توجد بيانات للعرض.')
      }
    </section>
  `;
}

function renderMonthlyTable(data) {
  const rows = (data?.by_month || []).map(row => `
    <tr>
      <td>${escapeHTML(formatMonth(row.month))}</td>
      <td>${cash(row.s)}</td>
      <td>${cash(row.c)}</td>
      <td>${cash(row.e)}</td>
      <td>${cash(row.net)}</td>
    </tr>
  `);

  return renderTable({
    title: 'ملخص المبيعات شهر بشهر',
    headers: ['الشهر', 'المبيعات', 'التكلفة', 'المصاريف', 'صافي بعد المصروفات'],
    rows,
    empty: 'لا توجد بيانات شهرية.'
  });
}

function renderCategoryTable(data) {
  const rows = (data?.by_category || []).map(row => `
    <tr>
      <td>${escapeHTML(row.category || 'بدون قسم')}</td>
      <td>${cash(row.s)}</td>
      <td>${cash(row.net)}</td>
      <td>${num(row.u)}</td>
    </tr>
  `);

  return renderTable({
    title: 'ربح إجمالي حسب القسم',
    headers: ['القسم', 'المبيعات', 'ربح إجمالي', 'الوحدات'],
    rows,
    empty: 'لا توجد بيانات أقسام لهذا الشهر.'
  });
}

function renderTopItemsTable(data) {
  const rows = (data?.top_items || []).map(row => `
    <tr>
      <td>${escapeHTML(row.name || '—')}</td>
      <td>${num(row.qty)}</td>
      <td>${cash(row.cost)}</td>
    </tr>
  `);

  return renderTable({
    title: 'أفضل الأصناف',
    headers: ['الصنف', 'الكمية', 'التكلفة'],
    rows,
    empty: 'لا توجد أصناف مباعة لهذا الشهر.'
  });
}

function renderExpenseCategoriesTable(data) {
  const rows = (data?.expenses_by_category || []).map(row => `
    <tr>
      <td>${escapeHTML(row.category || 'بدون قسم')}</td>
      <td>${cash(row.amount)}</td>
      <td>${num(row.n)}</td>
    </tr>
  `);

  return renderTable({
    title: 'المصاريف حسب القسم',
    headers: ['القسم', 'المبلغ', 'عدد العمليات'],
    rows,
    empty: 'لا توجد مصاريف مسجلة لهذا الشهر.'
  });
}

function renderCancellationsTable(data) {
  const list = data?.cancellations || [];
  const methodLabel = value => (value === 'cash' ? 'كاش' : value === 'transfer' ? 'تحويل' : (value || '—'));

  const rows = list.map(row => `
    <tr>
      <td>${escapeHTML(String(row.at || '').slice(0, 10))}</td>
      <td>${row.invoice_no == null ? '—' : escapeHTML(String(row.invoice_no))}</td>
      <td>${cash(row.amount)}</td>
      <td>${escapeHTML(methodLabel(row.method))}</td>
      <td>${escapeHTML(row.reason || '—')}</td>
    </tr>
  `);

  return renderTable({
    title: 'المرتجعات والإلغاءات',
    headers: ['التاريخ', 'رقم الفاتورة', 'المبلغ', 'الطريقة', 'السبب'],
    rows,
    empty: 'لا توجد إلغاءات في هذا الشهر.'
  });
}

function renderLowStock(data) {
  const rows = (data?.low_stock || []).map(row => `
    <tr>
      <td>${escapeHTML(row.name || '—')}</td>
      <td>${num(row.stock_qty)} ${escapeHTML(row.unit || '')}</td>
      <td>${num(row.min_qty)}</td>
    </tr>
  `);

  return renderTable({
    title: 'أصناف محتاجة طلب',
    headers: ['الصنف', 'المخزون الحالي', 'حد التنبيه'],
    rows,
    empty: 'لا توجد أصناف تحت حد التنبيه.'
  });
}

function renderStock(data) {
  const stock = data?.stock || {};

  return `
    <section class="reports-section reports-stock-section">
      <div class="reports-section-head">
        <h2>قيمة المخزون</h2>
      </div>

      <div class="reports-stock-grid">
        <article class="reports-stock-card">
          <span>قيمة المخزون</span>
          <strong>${cash(stock.value)}</strong>
          <small>${currencyLabel()}</small>
        </article>

        <article class="reports-stock-card">
          <span>عدد الأصناف</span>
          <strong>${num(stock.items)}</strong>
        </article>

        <article class="reports-stock-card">
          <span>نفد من المخزون</span>
          <strong>${num(stock.out_count)}</strong>
        </article>

        <article class="reports-stock-card">
          <span>قريب من النفاد</span>
          <strong>${num(stock.low_count)}</strong>
        </article>
      </div>
    </section>
  `;
}

function render() {
  if (!container || !mounted) return;

  if (loading && !allReports) {
    container.innerHTML = `
      <section class="reports-page">
        <div class="reports-state">جاري تحميل التقارير...</div>
      </section>
    `;
    return;
  }

  if (errorMessage && !allReports) {
    container.innerHTML = `
      <section class="reports-page">
        <div class="reports-error" role="alert">
          <p>${escapeHTML(errorMessage)}</p>
          <button type="button" class="reports-retry">إعادة المحاولة</button>
        </div>
      </section>
    `;
    container.querySelector('.reports-retry')?.addEventListener('click', loadInitialData);
    return;
  }

  const monthTotals = monthReport?.month_totals || {};
  const monthlyRows = allReports?.by_month || [];
  const dailyRows = allReports?.by_day || [];

  container.innerHTML = `
    <section class="reports-page">
      <header class="reports-header">
        <div>
          <h1>التقارير</h1>
          <p>ملخص المبيعات والأرباح والمخزون</p>
        </div>

        <div class="reports-actions">
          <label class="reports-month-control">
            <span>الشهر</span>
            <span class="reports-month-label">${escapeHTML(monthLabelAr(selectedMonth))}</span>
            <input
              class="reports-month-input"
              type="month"
              value="${escapeHTML(selectedMonth)}"
              aria-label="اختيار شهر التقرير"
            >
          </label>

          <button type="button" class="reports-export">
            تصدير CSV
          </button>
        </div>
      </header>

      ${errorMessage ? `<div class="reports-inline-error">${escapeHTML(errorMessage)}</div>` : ''}

      <section class="reports-kpis" aria-label="ملخص الشهر">
        ${renderKPI('مبيعات الشهر (بدون ضريبة)', monthTotals.s)}
        ${renderKPI('صافي الشهر بعد المصروفات', monthTotals.net)}
        ${renderKPI('تكلفة الشهر', monthTotals.c)}
        ${renderKPI('مصاريف الشهر', monthTotals.e)}
      </section>

      <section class="reports-section reports-chart-section">
        <div class="reports-section-head">
          <h2>المبيعات خلال آخر 14 يوم</h2>
          <span class="reports-section-note">القيم حسب الأيام</span>
        </div>
        ${renderBarChart(dailyRows)}
      </section>

      ${renderMonthlyTable({ by_month: monthlyRows })}

      <div class="reports-two-columns">
        ${renderCategoryTable(monthReport)}
        ${renderTopItemsTable(monthReport)}
      </div>

      <div class="reports-two-columns">
        ${renderExpenseCategoriesTable(monthReport)}
        ${renderCancellationsTable(monthReport)}
      </div>

      <div class="reports-two-columns">
        ${renderLowStock(monthReport)}
      </div>

      ${renderStock(monthReport)}
    </section>
  `;

  container.querySelector('.reports-month-input')?.addEventListener('change', event => {
    const value = event.target.value;

    if (!/^\\d{4}-\\d{2}$/.test(value) || value === selectedMonth) return;

    loadMonth(value);
  });

  container.querySelector('.reports-export')?.addEventListener('click', exportCSV);
}

async function ensureState(signal) {
  if (pageState?.today?.month) return pageState;

  const data = await getJSON('/api/state', signal);

  if (!data?.today?.month) {
    throw new Error('بيانات الشهر الحالي غير موجودة في /api/state.');
  }

  pageState = data;
  return pageState;
}

async function loadInitialData() {
  if (!container || !mounted) return;

  controller?.abort();
  controller = new AbortController();

  const currentController = controller;
  const version = ++requestVersion;

  loading = true;
  errorMessage = '';
  render();

  try {
    await ensureState(currentController.signal);

    if (!mounted || version !== requestVersion) return;

    selectedMonth = pageState.today.month;

    const [reports, selectedReport] = await Promise.all([
      getJSON('/api/reports', currentController.signal),
      getJSON(
        `/api/report?month=${encodeURIComponent(selectedMonth)}`,
        currentController.signal
      )
    ]);

    if (!mounted || version !== requestVersion) return;

    allReports = reports;
    monthReport = selectedReport;
    loading = false;
    errorMessage = '';
    render();
  } catch (error) {
    if (error.name === 'AbortError') return;

    if (!mounted || version !== requestVersion) return;

    loading = false;
    errorMessage = error.message || 'تعذر تحميل التقارير.';
    render();
  }
}

async function loadMonth(month) {
  if (!container || !mounted) return;

  controller?.abort();
  controller = new AbortController();

  const currentController = controller;
  const version = ++requestVersion;

  selectedMonth = month;
  loading = true;
  errorMessage = '';
  render();

  try {
    const data = await getJSON(
      `/api/report?month=${encodeURIComponent(month)}`,
      currentController.signal
    );

    if (!mounted || version !== requestVersion) return;

    monthReport = data;
    loading = false;
    errorMessage = '';
    render();
  } catch (error) {
    if (error.name === 'AbortError') return;

    if (!mounted || version !== requestVersion) return;

    loading = false;
    errorMessage = error.message || 'تعذر تحميل تقرير الشهر.';
    render();
  }
}

function csvCell(value) {
  const text = String(value ?? '');
  return `"${text.replace(/"/g, '""')}"`;
}

function exportCSV() {
  if (!container) return;

  const tables = [...container.querySelectorAll('.reports-table')];

  if (!tables.length) {
    errorMessage = 'لا توجد جداول لتصديرها.';
    render();
    return;
  }

  const lines = [];

  for (const table of tables) {
    const section = table.closest('.reports-section');
    const title = section?.querySelector('h2')?.textContent?.trim() || 'تقرير';

    lines.push(csvCell(title));
    for (const row of table.querySelectorAll('tr')) {
      const cells = [...row.querySelectorAll('th,td')].map(cell =>
        csvCell(cell.textContent.trim())
      );
      lines.push(cells.join(','));
    }
    lines.push('');
  }

  const csv = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = url;
  link.download = `misk-reports-${selectedMonth || 'export'}.csv`;
  link.style.display = 'none';

  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function mount(target, initialState) {
  container = target;
  pageState = initialState || null;
  allReports = null;
  monthReport = null;
  selectedMonth = pageState?.today?.month || '';
  loading = true;
  errorMessage = '';
  mounted = true;

  render();
  loadInitialData();
}

export function unmount() {
  mounted = false;
  requestVersion += 1;
  controller?.abort();
  controller = null;

  container = null;
  pageState = null;
  allReports = null;
  monthReport = null;
  selectedMonth = '';
  loading = false;
  errorMessage = '';
}
