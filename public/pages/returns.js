import { noun } from '/js/plural.js';


'use strict';

import { parseNum } from '../js/number-input.js';
import { money, headline, quantity, digits } from '../js/money.js';
import { openInvoice } from '../js/invoice.js';

let mountedContainer = null;
let requestController = null;
let sales = [];
let salesPageFull = false;
let returns = [];
let currency = '';
let shopSettings = {};
let activeFilter = 'all';
let searchQuery = '';
let advancedDate = '';
let selectedSaleId = '';
let selectedSaleItems = [];
let quantities = new Map();
let busy = false;

const RETURN_REASONS = [
  'عيب',
  'العميل غيّر رأيه',
  'صلاحية',
  'غلط في التركيبة'
];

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

function number(value) {
  return Number(value || 0);
}

function moneyText(value) {
  return headline(value);
}

function quantityText(value) {
  return quantity(value);
}

function dateValue(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dateLabel(value) {
  const date = dateValue(value);
  if (!date) return '—';

  // one compact Latin string that fits the column at 1440 and at 390
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');

  return `${day}/${month}/${year} ${hour}:${minute}`;
}

function dayKey(value) {
  const date = dateValue(value);
  if (!date) return '';

  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-');
}

function invoiceNumberMap() {
  const ascending = [...sales].sort(
    (a, b) => new Date(a.created_at || a.at) -
      new Date(b.created_at || b.at)
  );

  const map = new Map();

  ascending.forEach((sale, index) => {
    map.set(String(sale.id), String(index + 1).padStart(3, '0'));
  });

  return map;
}

function invoiceNumber(sale, numbers) {
  // the number stored on the sale wins: it is the same on every screen
  if (sale.invoice_no != null && sale.invoice_no !== '') {
    return String(sale.invoice_no).padStart(3, '0');
  }

  return numbers.get(String(sale.id)) || String(sale.id);
}

function paymentLabel(method) {
  return method === 'card' ? 'بطاقة' :
    method === 'transfer' ? 'بطاقة' :
    method === 'cash' ? 'نقدي' : '—';
}

function statusLabel(sale) {
  if (sale.invoice_type === 'return') return 'مرتجع';
  if (number(sale.remaining) > 0) return 'آجل';
  return 'مدفوع';
}

function typeLabel(sale) {
  return sale.invoice_type === 'return' ? 'مرتجع' : 'بيع';
}

function saleDate(sale) {
  return sale.created_at || sale.at;
}

function shortReturnId(id) {
  const text = String(id ?? '').trim();
  return text.slice(0, 8);
}

function allRows() {
  const numbers = invoiceNumberMap();

  const saleRows = sales.map(sale => ({
    ...sale,
    row_type: 'sale',
    row_id: `sale-${sale.id}`,
    invoice_number: invoiceNumber(sale, numbers),
    date: saleDate(sale),
    amount: number(sale.total),
    paid_amount: number(sale.paid),
    customer: sale.customer_name || 'عميل نقدي',
    method: sale.payment_method
  }));

  const returnRows = returns.map(item => {
    const original = sales.find(
      sale => String(sale.id) === String(item.sale_id)
    );

    const shortId = shortReturnId(item.id);

    return {
      ...item,
      row_type: 'return',
      row_id: `return-${item.id}`,
      id: item.id,
      invoice_number: shortId,
      invoice_number_full: item.id,
      date: item.created_at || item.at,
      amount: number(item.total),
      paid_amount: number(item.refund?.amount ?? 0),
      customer: original?.customer_name || 'عميل نقدي',
      method: item.refund?.method || '',
      invoice_type: 'return',
      payment_method: item.refund?.method || ''
    };
  });

  return [...saleRows, ...returnRows].sort(
    (a, b) => new Date(b.date) - new Date(a.date)
  );
}

function filteredRows() {
  const today = dayKey(new Date());
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = dayKey(yesterdayDate);

  const query = searchQuery.trim().toLocaleLowerCase();

  return allRows().filter(row => {
    const rowDay = dayKey(row.date);

    if (activeFilter === 'today' && rowDay !== today) return false;
    if (activeFilter === 'yesterday' && rowDay !== yesterday) return false;

    if (advancedDate && rowDay !== advancedDate) return false;

    if (query) {
      const searchable = [
        row.invoice_number,
        row.id,
        row.customer
      ].join(' ').toLocaleLowerCase();

      if (!searchable.includes(query)) return false;
    }

    return true;
  });
}

function selectedSale() {
  return sales.find(
    sale => String(sale.id) === String(selectedSaleId)
  ) || null;
}

function lineNetShare(item, qty) {
  const sold = Number(item.qty) || 0;
  if (sold <= 0 || qty <= 0) return 0;

  const netLine = Number.isFinite(Number(item.net_line_total))
    ? Number(item.net_line_total)
    : Math.max(0, Number(item.line_total || 0) - Number(item.line_discount || 0));

  return netLine * (qty / sold);
}

function returnTotal() {
  const sale = selectedSale();
  if (!sale) return 0;

  let grossShares = 0;
  let netLinesAll = 0;

  for (const item of selectedSaleItems) {
    netLinesAll += lineNetShare(item, Number(item.qty) || 0);
  }

  for (const item of selectedSaleItems) {
    const qty = quantities.get(Number(item.id)) || 0;
    if (qty > 0) {
      grossShares += lineNetShare(item, qty);
    }
  }

  const invoiceDiscount = Math.max(0, Number(sale.discount) || 0);
  let invoiceShare = 0;

  if (invoiceDiscount > 0 && netLinesAll > 0) {
    invoiceShare = invoiceDiscount * (grossShares / netLinesAll);
  }

  return Math.max(0, grossShares - invoiceShare);
}

function renderFilters() {
  return `
    <section class="ir-filters" aria-label="فلاتر الفواتير">
      <div class="ir-filter-buttons">
        <button type="button" data-filter="all"
          class="${activeFilter === 'all' ? 'is-active' : ''}">الكل</button>
        <button type="button" data-filter="today"
          class="${activeFilter === 'today' ? 'is-active' : ''}">اليوم</button>
        <button type="button" data-filter="yesterday"
          class="${activeFilter === 'yesterday' ? 'is-active' : ''}">امبارح</button>
        <button type="button" data-advanced
          class="${activeFilter === 'advanced' ? 'is-active' : ''}">⚙️ بحث متقدم</button>
      </div>

      <div class="ir-search-row">
        <label class="ir-search">
          <span aria-hidden="true">🔍</span>
          <input type="search" data-search
            value="${escapeHtml(searchQuery)}"
            placeholder="رقم الفاتورة أو اسم العميل..."
            aria-label="بحث رقم الفاتورة أو اسم العميل">
        </label>
        <div class="ir-advanced-fields" data-advanced-fields
          ${activeFilter !== 'advanced' ? 'hidden' : ''}>
          <label>
            <span>تاريخ</span>
            <input type="date" data-date value="${escapeHtml(advancedDate)}">
          </label>
        </div>
        <button type="button" class="ir-clear" data-clear>مسح الفلتر</button>
      </div>
    </section>
  `;
}

function renderTable() {
  const rows = filteredRows();

  if (!rows.length) {
    return '<div class="ir-empty">مفيش فواتير مسجلة.</div>';
  }

  return `
    ${salesPageFull ? '<p class="ir-hint ir-more-hint">بتشوف آخر ٥٠ فاتورة. استخدم الفلتر أو البحث توصل للأقدم.</p>' : ''}
    <div class="ir-table-wrap">
      <table class="ir-table">
        <thead>
          <tr>
            <th>الرقم</th>
            <th>التاريخ</th>
            <th>العميل</th>
            <th>طريقة الدفع</th>
            <th>الحالة</th>
            <th>النوع</th>
            <th>الإجمالي</th>
            <th>المدفوع</th>
            <th>إجراءات</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(row => `
            <tr>
              <td data-label="الرقم" class="ir-number">
                ${escapeHtml(digits(row.invoice_number))}
              </td>
              <td data-label="التاريخ"><bdi dir="ltr">${escapeHtml(dateLabel(row.date))}</bdi></td>
              <td data-label="العميل">${escapeHtml(row.customer)}</td>
              <td data-label="طريقة الدفع">${escapeHtml(paymentLabel(row.method))}</td>
              <td data-label="الحالة">
                <span class="ir-status ${row.invoice_type === 'return' ? 'is-return' : ''}">
                  ${escapeHtml(statusLabel(row))}
                </span>
              </td>
              <td data-label="النوع">${escapeHtml(typeLabel(row))}</td>
              <td data-label="الإجمالي" class="ir-money">
                ${moneyText(row.amount)} ${escapeHtml(currency)}
              </td>
              <td data-label="المدفوع" class="ir-money">
                ${moneyText(row.paid_amount)} ${escapeHtml(currency)}
              </td>
              <td data-label="إجراءات">
                ${row.row_type === 'sale'
                  ? `<button type="button" class="ir-action"
                      data-view="${escapeHtml(row.id)}">عرض</button>
                     <button type="button" class="ir-action ir-return-action"
                      data-start-return="${escapeHtml(row.id)}">مرتجع</button>`
                  : `<span class="ir-no-action">—</span>`
                }
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderSaleOptions() {
  if (!sales.length) {
    return '<option value="">مفيش فواتير مسجلة</option>';
  }

  const numbers = invoiceNumberMap();

  return `
    <option value="">اختر الفاتورة</option>
    ${[...sales]
      .sort((a, b) => new Date(saleDate(b)) - new Date(saleDate(a)))
      .map(sale => `
        <option value="${escapeHtml(sale.id)}"
          ${String(sale.id) === String(selectedSaleId) ? 'selected' : ''}>
          فاتورة #${escapeHtml(digits(invoiceNumber(sale, numbers)))}
          · ${escapeHtml(sale.customer_name || 'عميل نقدي')}
          · ${moneyText(sale.total)} ${escapeHtml(currency)}
        </option>
      `).join('')}
  `;
}

function renderReturnItems() {
  if (!selectedSale()) {
    return '<p class="ir-hint">اختار الفاتورة عشان تظهر بنودها.</p>';
  }

  if (!selectedSaleItems.length) {
    return '<p class="ir-hint">مفيش بنود متاحة في الفاتورة.</p>';
  }

  return `
    <div class="ir-lines-wrap">
      <table class="ir-lines">
        <thead>
          <tr>
            <th>الصنف</th>
            <th>كمية</th>
            <th>رجع قبل كده</th>
            <th>المتاح</th>
            <th>السعر</th>
            <th>الكمية المرتجعة</th>
          </tr>
        </thead>
        <tbody>
          ${selectedSaleItems.map(item => {
            const available = Math.max(
              0,
              number(item.available ?? (number(item.qty) - number(item.returned)))
            );
            const value = quantities.get(Number(item.id)) || 0;

            return `
              <tr>
                <td data-label="الصنف">${escapeHtml(item.name)}</td>
                <td data-label="كمية">${quantityText(item.qty)}</td>
                <td data-label="رجع قبل كده">${quantityText(item.returned || 0)}</td>
                <td data-label="المتاح">${quantityText(available)}</td>
                <td data-label="السعر">${moneyText(item.price)} ${escapeHtml(currency)}</td>
                <td data-label="الكمية المرتجعة">
                  <input type="text" inputmode="decimal"
                    data-return-qty="${escapeHtml(item.id)}"
                    value="${value > 0 ? escapeHtml(quantityText(value)) : ''}"
                    placeholder="0"
                    aria-label="الكمية المرتجعة من ${escapeHtml(item.name)}"
                    ${available <= 0 ? 'disabled' : ''}>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function refundMethodLabel(method) {
  if (method === 'cash') return ' · كاش';
  if (method === 'transfer') return ' · كارت / تحويل';
  return '';
}

function renderReturnsList() {
  if (!returns.length) {
    return '<p class="ir-hint">مفيش مرتجعات مسجلة.</p>';
  }

  return `
    <div class="ir-recent-list">
      ${returns.map(item => {
        const fullId = String(item.id ?? item.return_id ?? '');
        const shortId = shortReturnId(fullId);
        const refundAmount = Number(item.refund?.amount ?? item.amount ?? 0);
        const refundMethod = item.refund?.method || '';

        return `
          <article class="ir-recent-item">
            <div>
              <strong title="${escapeHtml(fullId)}">مرتجع #${escapeHtml(digits(shortId))}</strong>
              <span>${escapeHtml(dateLabel(item.created_at || item.at))}</span>
            </div>
            <strong class="is-return">مرتجع <bdi class="num" dir="ltr">${moneyText(refundAmount)}</bdi> ${escapeHtml(currency)}${refundMethodLabel(refundMethod)}</strong>
            <p>${escapeHtml(item.note || item.reason || '—')}</p>
          </article>
        `;
      }).join('')}
    </div>
  `;
}

/* [إصلاح حسابي] رأس الفواتير: بيتحسب من قايمتين منفصلتين (مبيعات / مرتجعات) مش من
   القايمة المخلوطة — صف المرتجع قيمته موجبة، فجمعه مع المبيعات كان بيزوّد الإيراد.
   وبيتنادى من كل مكان بيغيّر الفلتر، مش مرة واحدة وقت التحميل. عرض بس. */
function updateInvoiceHeader() {
  const rows = filteredRows();

  const saleRows = rows.filter(row => row.row_type !== 'return');
  const returnRows = rows.filter(row => row.row_type === 'return');

  const salesTotal = saleRows.reduce((sum, row) => sum + (Number(row.total) || 0), 0);
  const returnsTotal = returnRows.reduce((sum, row) => sum + (Number(row.total) || 0), 0);
  const netTotal = salesTotal - returnsTotal;

  const headerParts = [
    `${digits(String(saleRows.length))} ${noun(saleRows.length, 'invoice')}`,
    `${digits(String(returnRows.length))} ${noun(returnRows.length, 'return')}`,
    `إجمالي ${moneyText(salesTotal)}`,
    `صافي ${moneyText(netTotal)} ${escapeHtml(currency)}`
  ];

  document.dispatchEvent(new CustomEvent('misk:pagesubtitle', {
    detail: {
      text: headerParts.join(' · ')
    }
  }));
}

function render(container) {
  const rows = filteredRows();

  updateInvoiceHeader();

  container.innerHTML = `
    <section class="ir-page" dir="rtl">

      ${renderFilters()}

      <section class="ir-panel" aria-label="الفواتير">
        <div class="ir-panel-heading">
          <h2>الفواتير</h2>
          <span>${escapeHtml(digits(filteredRows().length))}</span>
        </div>
        <div data-invoice-table>${renderTable()}</div>
      </section>

      <section class="ir-panel ir-return-panel" aria-label="مرتجع جديد">
        <h2>مرتجع جديد</h2>

        <label class="ir-field">
          <span>الفاتورة</span>
          <select data-return-sale>${renderSaleOptions()}</select>
        </label>

        <div data-return-items>${renderReturnItems()}</div>

        <div class="ir-return-fields">
          <label class="ir-field">
            <span>سبب المرتجع</span>
            <select data-return-reason>
              <option value="">اختر سبب المرتجع</option>
              ${RETURN_REASONS.map(reason =>
                `<option value="${escapeHtml(reason)}">${escapeHtml(reason)}</option>`
              ).join('')}
            </select>
          </label>

          <label class="ir-field">
            <span>ملاحظة</span>
            <textarea data-return-note rows="2"></textarea>
          </label>
        </div>

        <div class="ir-return-footer">
          <p>إجمالي المرتجع:
            <strong class="is-return" data-return-total>مرتجع <bdi class="num" dir="ltr">${moneyText(returnTotal())}</bdi></strong>
            ${escapeHtml(currency)}
          </p>
          <button type="button" data-submit-return>تنفيذ المرتجع</button>
        </div>
        <p class="ir-message" data-ir-message role="status" aria-live="polite"></p>
      </section>

      <section class="ir-panel">
        <h2>آخر المرتجعات</h2>
        <div data-returns-list>${renderReturnsList()}</div>
      </section>

      <div data-invoice-modal></div>
    </section>
  `;

  ensureStyles();
}
function ensureStyles() {
  if (document.getElementById('ir-page-styles')) return;

  const style = document.createElement('style');
  style.id = 'ir-page-styles';
  style.textContent = `
    .ir-page{display:grid;gap:16px;min-width:0;color:var(--text,var(--text-primary,inherit))}
    .ir-heading h1{margin:0;font-size:22px;font-weight:800}
    .ir-panel{min-width:0;padding:18px;border:1px solid var(--border,#ddd);border-radius:14px;background:var(--surface,#fff)}
    .ir-panel h2{margin:0 0 15px;font-size:17px;font-weight:800}
    .ir-panel-heading{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px}
    .ir-panel-heading h2{margin:0}
    .ir-panel-heading>span{font-size:13px;color:var(--muted,#777)}
    .ir-filters{display:grid;gap:12px}
    .ir-filter-buttons,.ir-search-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .ir-filter-buttons button,.ir-clear,.ir-action{border:1px solid var(--border,#ddd);border-radius:9px;background:var(--surface,#fff);color:inherit;padding:9px 14px;font:inherit;cursor:pointer}
    .ir-filter-buttons button.is-active{background:var(--primary,var(--accent,#75551b));border-color:var(--primary,var(--accent,#75551b));color:#fff}
    .ir-search{display:flex;align-items:center;gap:8px;flex:1;min-width:220px;padding:0 12px;border:1px solid var(--border,#ddd);border-radius:9px;background:var(--surface,#fff)}
    .ir-search input{width:100%;min-width:0;height:42px;border:0;outline:0;background:transparent;color:inherit;font:inherit}
    .ir-advanced-fields label{display:grid;gap:5px;font-size:12px}
    .ir-advanced-fields input{height:42px;padding:0 10px;border:1px solid var(--border,#ddd);border-radius:9px;background:var(--surface,#fff);color:inherit;font:inherit}
    .ir-clear{white-space:nowrap}
    .ir-table-wrap,.ir-lines-wrap{width:100%;overflow-x:auto}
    .ir-table,.ir-lines{width:100%;border-collapse:collapse;text-align:right;white-space:nowrap}
    .ir-table th,.ir-table td,.ir-lines th,.ir-lines td{padding:12px 10px;border-bottom:1px solid var(--border,#e5e5e5);font-size:13px}
    .ir-table th,.ir-lines th{font-weight:700;color:var(--muted,#777);background:var(--surface-alt,#f8f8f8)}
    .ir-table tbody tr:last-child td,.ir-lines tbody tr:last-child td{border-bottom:0}
    .ir-number,.ir-money{font-variant-numeric:tabular-nums}
    .ir-status{display:inline-block;padding:4px 9px;border-radius:20px;background:var(--surface-alt,#eee);font-size:12px}
    .ir-status.is-return{background:#fce9e9;color:#a32b2b}
    .ir-action{padding:6px 10px;font-size:12px}
    .ir-return-action{margin-inline-start:4px}
    .ir-empty,.ir-hint{padding:18px;text-align:center;color:var(--muted,#777);font-size:13px}
    .ir-field{display:grid;gap:7px;min-width:0;font-size:13px;font-weight:700}
    .ir-field select,.ir-field textarea{width:100%;min-width:0;box-sizing:border-box;padding:11px;border:1px solid var(--border,#ddd);border-radius:9px;background:var(--surface,#fff);color:inherit;font:inherit}
    .ir-field select{min-height:43px}
    .ir-field textarea{resize:vertical}
    .ir-return-panel{display:grid;gap:14px}
    .ir-return-panel>h2{margin:0}
    .ir-return-fields{display:grid;grid-template-columns:1fr 2fr;gap:12px}
    .ir-return-footer{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
    .ir-return-footer p{margin:0;font-size:14px}
    .ir-return-footer button{border:0;border-radius:9px;padding:12px 20px;background:var(--primary,var(--accent,#75551b));color:#fff;font:inherit;font-weight:700;cursor:pointer}
    .ir-return-footer button:disabled{opacity:.55;cursor:not-allowed}
    .ir-message{min-height:20px;margin:0;font-size:13px}
    .ir-message[data-kind=error]{color:#c33}
    .ir-message[data-kind=success]{color:#16834b}
    .ir-recent-list{display:grid;gap:10px}
    .ir-recent-item{padding:12px;border:1px solid var(--border,#ddd);border-radius:10px}
    .ir-recent-item>div{display:flex;justify-content:space-between;gap:10px}
    .ir-recent-item span,.ir-recent-item p{color:var(--muted,#777);font-size:12px}
    .ir-recent-item p{margin:8px 0 0}
    .ir-modal-backdrop{position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:16px;background:#0009}
    .ir-modal{width:min(760px,100%);max-height:90dvh;overflow:auto;padding:20px;border-radius:14px;background:var(--surface,#fff);color:var(--text,inherit)}
    .ir-modal-head{display:flex;justify-content:space-between;align-items:center;gap:12px}
    .ir-modal-head h2{margin:0;font-size:19px}
    .ir-modal-close{border:1px solid var(--border,#ddd);border-radius:8px;padding:7px 12px;background:transparent;color:inherit;cursor:pointer}
    .ir-modal-info{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:16px 0}
    .ir-modal-info>div{padding:10px;border-radius:8px;background:var(--surface-alt,#f5f5f5)}
    .ir-modal-info span{display:block;margin-bottom:5px;color:var(--muted,#777);font-size:11px}
    .ir-modal-info strong{font-size:13px}
    .ir-modal-actions{display:flex;justify-content:flex-end;margin-top:16px}
    .ir-modal-actions button{border:0;border-radius:9px;padding:11px 18px;background:var(--primary,var(--accent,#75551b));color:#fff;font:inherit;cursor:pointer}
    .ir-modal-error{padding:20px;text-align:center;color:#c33}
    @media(max-width:600px){
      .ir-panel{padding:13px}
      .ir-heading h1{font-size:19px}
      .ir-filter-buttons{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
      .ir-filter-buttons button{padding:10px 5px}
      .ir-search-row{align-items:stretch}
      .ir-search{flex-basis:100%;box-sizing:border-box}
      .ir-advanced-fields{flex:1}
      .ir-advanced-fields label{width:100%}
      .ir-clear{flex:1}
      .ir-table-wrap{overflow:visible}
      .ir-table,.ir-table tbody,.ir-table tr,.ir-table td{display:block;width:100%;box-sizing:border-box}
      .ir-table thead{display:none}
      .ir-table tbody{display:grid;gap:10px}
      .ir-table tr{padding:10px;border:1px solid var(--border,#ddd);border-radius:10px;background:var(--surface,#fff)}
      .ir-table td{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:7px 2px;border:0;white-space:normal;text-align:start}
      .ir-table td::before{content:attr(data-label);flex-shrink:0;color:var(--muted,#777);font-size:12px}
      .ir-table td[data-label=إجراءات]{justify-content:flex-start}
      .ir-table td[data-label=إجراءات]::before{margin-inline-end:auto}
      .ir-return-fields{grid-template-columns:1fr}
      .ir-lines-wrap{overflow:visible}
      .ir-lines,.ir-lines tbody,.ir-lines tr,.ir-lines td{display:block;width:100%;box-sizing:border-box}
      .ir-lines thead{display:none}
      .ir-lines tbody{display:grid;gap:10px}
      .ir-lines tr{padding:10px;border:1px solid var(--border,#ddd);border-radius:9px}
      .ir-lines td{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 0;border:0;white-space:normal}
      .ir-lines td::before{content:attr(data-label);font-size:12px;color:var(--muted,#777);flex-shrink:0}
      .ir-lines input{width:95px;max-width:45%;box-sizing:border-box;padding:8px;border:1px solid var(--border,#ddd);border-radius:7px;background:var(--surface,#fff);color:inherit;font:inherit}
      .ir-modal-info{grid-template-columns:repeat(2,minmax(0,1fr))}
    }
    @media(max-width:360px){
      .ir-modal-info{grid-template-columns:1fr}
    }

    /* [البند ٩] الفواتير: سكرول واحد.
       misk-ui.css فيه .ir-panel:has(table){max-height:calc(100vh - 210px);overflow-y:auto}
       فمع ٢٧ فاتورة كان بيطلع سكرول جوه سكرول (٧ باينة من ٢٧) والفلاتر بتسكرول مع الصفحة.
       هنا: الصفحة هي السكرول الوحيد، والفلاتر ثابتة تحت الشريط العلوي. */
    .ir-page > .ir-panel:has(table){
      min-height:0;
      max-height:none;
      overflow-y:visible;
    }
    .ir-page > .ir-panel:has(table) thead th{
      position:static;
    }
    .ir-page .ir-filters{
      position:sticky;
      top:var(--topbar-height,70px);
      z-index:3;
      padding:10px 0;
      background:var(--bg,var(--surface,#fff));
      border-bottom:1px solid var(--border,#ddd);
    }
  `;

  document.head.appendChild(style);
}

function setMessage(container, message, kind = '') {
  const box = container.querySelector('[data-ir-message]');
  if (!box) return;

  box.textContent = message;
  box.dataset.kind = kind;
}

function refreshTable(container) {
  const table = container.querySelector('[data-invoice-table]');
  if (table) table.innerHTML = renderTable();

  const count = container.querySelector('.ir-panel-heading>span');
  if (count) count.textContent = digits(filteredRows().length);

  /* الرأس بيتحدّث مع الجدول — أي فلتر أو بحث بيعدّي من هنا */
  updateInvoiceHeader();
}

function refreshReturnItems(container) {
  const target = container.querySelector('[data-return-items]');
  if (target) target.innerHTML = renderReturnItems();

  const total = container.querySelector('[data-return-total]');
  if (total) total.textContent = moneyText(returnTotal());
}

async function loadSaleItems(saleId, container) {
  selectedSaleId = String(saleId || '');
  selectedSaleItems = [];
  quantities = new Map();

  if (!selectedSaleId) {
    refreshReturnItems(container);
    return;
  }

  const target = container.querySelector('[data-return-items]');
  if (target) target.innerHTML = '<p class="ir-hint">جاري تحميل بنود الفاتورة...</p>';

  try {
    const response = await fetch(
      `/api/sales/${encodeURIComponent(selectedSaleId)}`
    );

    if (!response.ok) throw new Error('تعذّر تحميل بنود الفاتورة.');

    const body = await response.json();
    selectedSaleItems = Array.isArray(body.items) ? body.items : [];

    if (String(selectedSaleId) !== String(container.querySelector('[data-return-sale]')?.value || '')) {
      return;
    }

    refreshReturnItems(container);
  } catch (error) {
    if (target) {
      target.innerHTML = `<p class="ir-message" data-kind="error">${escapeHtml(error.message)}</p>`;
    }
  }
}

async function showInvoice(saleId, container) {
  const modalHost = container.querySelector('[data-invoice-modal]');
  if (!modalHost) return;

  modalHost.innerHTML = `
    <div class="ir-modal-backdrop" data-modal-backdrop>
      <section class="ir-modal" role="dialog" aria-modal="true"
        aria-labelledby="ir-modal-title">
        <div class="ir-modal-head">
          <h2 id="ir-modal-title">الفاتورة</h2>
          <button type="button" class="ir-modal-close" data-close-modal>إغلاق</button>
        </div>
        <p class="ir-hint">جاري تحميل بيانات الفاتورة...</p>
      </section>
    </div>
  `;

  try {
    const response = await fetch(
      `/api/sales/${encodeURIComponent(saleId)}`
    );

    if (!response.ok) throw new Error('تعذّر تحميل الفاتورة.');

    const body = await response.json();
    const sale = body.sale;
    const items = Array.isArray(body.items) ? body.items : [];

    if (!sale) throw new Error('بيانات الفاتورة غير متاحة.');

    const numbers = invoiceNumberMap();
    const invoiceNo = invoiceNumber(sale, numbers);

    modalHost.innerHTML = `
      <div class="ir-modal-backdrop" data-modal-backdrop>
        <section class="ir-modal" role="dialog" aria-modal="true"
          aria-labelledby="ir-modal-title">
          <div class="ir-modal-head">
            <h2 id="ir-modal-title">فاتورة #${escapeHtml(digits(invoiceNo))}</h2>
            <button type="button" class="ir-modal-close" data-close-modal>إغلاق</button>
          </div>

          <div class="ir-modal-info">
            <div><span>التاريخ</span><strong>${escapeHtml(dateLabel(sale.at))}</strong></div>
            <div><span>العميل</span><strong>${escapeHtml(sale.customer_name || 'عميل نقدي')}</strong></div>
            <div><span>طريقة الدفع</span><strong>${escapeHtml(paymentLabel(sale.payment_method))}</strong></div>
            <div><span>الإجمالي</span><strong>${moneyText(sale.total)} ${escapeHtml(currency)}</strong></div>
            <div><span>المدفوع</span><strong>${moneyText(sale.paid)} ${escapeHtml(currency)}</strong></div>
            <div><span>المتبقي</span><strong>${moneyText(sale.remaining)} ${escapeHtml(currency)}</strong></div>
          </div>

          ${(() => {
            const hasDiscount = items.some(item => Number(item.line_discount) > 0);
            const total = items.reduce(
              (sum, item) => sum + (Number(item.net_line_total) || Number(item.line_total) || 0),
              0
            );
            return `
              <div class="ir-lines-wrap">
                <table class="ir-lines">
                  <thead>
                    <tr>
                      <th>الصنف</th>
                      <th>كمية</th>
                      <th>السعر</th>
                      ${hasDiscount ? '<th>خصم</th>' : ''}
                      <th>الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${items.map(item => {
                      const net = Number(item.net_line_total);
                      const finalTotal = Number.isFinite(net) ? net : Number(item.line_total) || 0;
                      return `
                        <tr>
                          <td data-label="الصنف">${escapeHtml(item.name)}</td>
                          <td data-label="كمية">${quantityText(item.qty)}${item.unit_label ? ` ${escapeHtml(item.unit_label)}` : ''}</td>
                          <td data-label="السعر">${moneyText(item.price)} ${escapeHtml(currency)}</td>
                          ${hasDiscount ? `<td data-label="خصم">${Number(item.line_discount) > 0 ? `${moneyText(item.line_discount)} ${escapeHtml(currency)}` : '—'}</td>` : ''}
                          <td data-label="الإجمالي">${moneyText(finalTotal)} ${escapeHtml(currency)}</td>
                        </tr>
                      `;
                    }).join('')}
                  </tbody>
                </table>
              </div>
            `;
          })()}

          <div class="ir-modal-actions">
            <button type="button" data-print-invoice="${escapeHtml(sale.id)}"
              data-invoice-number="${escapeHtml(invoiceNo)}">🖨️ طباعة الإيصال</button>
          </div>
        </section>
      </div>
    `;
  } catch (error) {
    modalHost.innerHTML = `
      <div class="ir-modal-backdrop" data-modal-backdrop>
        <section class="ir-modal" role="dialog" aria-modal="true">
          <div class="ir-modal-head">
            <h2>الفاتورة</h2>
            <button type="button" class="ir-modal-close" data-close-modal>إغلاق</button>
          </div>
          <p class="ir-modal-error">${escapeHtml(error.message)}</p>
        </section>
      </div>
    `;
  }
}

async function submitReturn(container) {
  if (busy) return;

  const sale = selectedSale();

  if (!sale) {
    setMessage(container, 'اختار الفاتورة الأول.', 'error');
    return;
  }

  const reason = container.querySelector('[data-return-reason]')?.value || '';
  const note = container.querySelector('[data-return-note]')?.value.trim() || '';

  if (!RETURN_REASONS.includes(reason)) {
    setMessage(container, 'اختار سبب المرتجع.', 'error');
    return;
  }

  const items = [];

  for (const [id, qty] of quantities) {
    if (qty > 0) {
      items.push({
        sale_item_id: Number(id),
        qty
      });
    }
  }

  if (!items.length) {
    setMessage(container, 'حدّد كمية في بند واحد على الأقل.', 'error');
    return;
  }

  const button = container.querySelector('[data-submit-return]');
  busy = true;
  if (button) button.disabled = true;

  setMessage(container, 'جاري تنفيذ المرتجع...');

  try {
    const response = await fetch('/api/returns', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sale_id: sale.id,
        reason,
        note,
        items
      })
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      if (response.status === 409 && body?.error === 'invalid_return_qty') {
        throw new Error(
          `الكمية أكبر من المتاح في «${body.name}» (المتاح ${quantityText(body.available)})`
        );
      }

      const code = body?.error;
      throw new Error(
        code === 'invalid_reason' ? 'سبب المرتجع غير صالح.' :
        code === 'sale_not_found' ? 'الفاتورة مش موجودة.' :
        code === 'no_open_shift' ? 'مفيش وردية مفتوحة — افتح وردية الأول عشان تقدر ترد كاش.' :
        `حصل خطأ (${response.status})`
      );
    }

    quantities = new Map();
    selectedSaleItems = [];

    await loadData(container, false);

    const reasonSelect = container.querySelector('[data-return-reason]');
    const noteInput = container.querySelector('[data-return-note]');
    if (reasonSelect) reasonSelect.value = '';
    if (noteInput) noteInput.value = '';

    const refund = body?.return?.refund || {};
    const refundAmount = Number(refund.amount) || 0;
    const refundMethod = String(refund.method || '');

    let successText = 'تم تنفيذ المرتجع.';
    if (refundAmount > 0) {
      const methodLabel = refundMethod === 'transfer' ? 'على الكارت' : 'كاش';
      successText = `تم تنفيذ المرتجع — اترد ${moneyText(refundAmount)} ${currency} ${methodLabel}`;
    }

    setMessage(container, successText, 'success');
  } catch (error) {
    setMessage(container, error.message, 'error');
  } finally {
    busy = false;
    const currentButton = container.querySelector('[data-submit-return]');
    if (currentButton) currentButton.disabled = false;
  }
}
async function loadData(container, showLoading = true) {
  if (showLoading) {
    if (requestController) requestController.abort();
    requestController = new AbortController();
  }

  const signal = requestController?.signal;

  if (showLoading) {
    container.innerHTML = `
      <div class="page-loading" role="status" aria-live="polite">
        جاري تحميل الفواتير والمرتجعات...
      </div>
    `;
  }

  const [salesResponse, returnsResponse, stateResponse] = await Promise.all([
    fetch('/api/sales?limit=50', { signal }),
    fetch('/api/returns?limit=20', { signal }),
    fetch('/api/state', { signal })
  ]);

  if (!salesResponse.ok || !returnsResponse.ok) {
    throw new Error('تعذّر تحميل الفواتير والمرتجعات.');
  }

  const [salesBody, returnsBody] = await Promise.all([
    salesResponse.json(),
    returnsResponse.json()
  ]);

  sales = Array.isArray(salesBody.sales) ? salesBody.sales : [];
  /* [خارج الخطة] السيرفر بيقصّ limit على ٥٠. لو رجع ٥٠ بالظبط يبقى فيه فواتير أقدم مش محمّلة */
  salesPageFull = sales.length >= 50;
  returns = Array.isArray(returnsBody.returns) ? returnsBody.returns : [];

  if (stateResponse.ok) {
    const state = await stateResponse.json();
    currency = state?.settings?.currency || '';
    shopSettings = state?.settings || {};
  }

  if (selectedSaleId && !sales.some(
    sale => String(sale.id) === String(selectedSaleId)
  )) {
    selectedSaleId = '';
    selectedSaleItems = [];
    quantities = new Map();
  }

  if (mountedContainer !== container) return;

  render(container);

  if (container.dataset.irBound === 'true') return;
  container.dataset.irBound = 'true';

  container.addEventListener('click', async event => {
    const filterButton = event.target.closest('[data-filter]');

    if (filterButton) {
      activeFilter = filterButton.dataset.filter;
      refreshTable(container);

      container.querySelectorAll('[data-filter]').forEach(button => {
        button.classList.toggle(
          'is-active',
          button.dataset.filter === activeFilter
        );
      });

      const fields = container.querySelector('[data-advanced-fields]');
      if (fields) fields.hidden = activeFilter !== 'advanced';
      return;
    }

    if (event.target.closest('[data-advanced]')) {
      activeFilter = 'advanced';

      container.querySelectorAll('[data-filter]').forEach(button => {
        button.classList.remove('is-active');
      });

      const button = container.querySelector('[data-advanced]');
      button?.classList.add('is-active');

      const fields = container.querySelector('[data-advanced-fields]');
      if (fields) fields.hidden = false;
      return;
    }

    if (event.target.closest('[data-clear]')) {
      activeFilter = 'all';
      searchQuery = '';
      advancedDate = '';

      const search = container.querySelector('[data-search]');
      const date = container.querySelector('[data-date]');
      if (search) search.value = '';
      if (date) date.value = '';

      container.querySelectorAll('[data-filter]').forEach(button => {
        button.classList.toggle(
          'is-active',
          button.dataset.filter === 'all'
        );
      });

      const advanced = container.querySelector('[data-advanced]');
      advanced?.classList.remove('is-active');

      const fields = container.querySelector('[data-advanced-fields]');
      if (fields) fields.hidden = true;

      refreshTable(container);
      return;
    }

    const viewButton = event.target.closest('[data-view]');
    if (viewButton) {
      await showInvoice(viewButton.dataset.view, container);
      return;
    }

    const returnButton = event.target.closest('[data-start-return]');
    if (returnButton) {
      selectedSaleId = String(returnButton.dataset.startReturn);

      const select = container.querySelector('[data-return-sale]');
      if (select) select.value = selectedSaleId;

      await loadSaleItems(selectedSaleId, container);

      container.querySelector('[data-return-reason]')?.focus();
      container.querySelector('[data-return-items]')?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest'
      });
      return;
    }

    if (event.target.closest('[data-submit-return]')) {
      await submitReturn(container);
      return;
    }

    const printButton = event.target.closest('[data-print-invoice]');
    if (printButton) {
      openInvoice(printButton.dataset.printInvoice, {
        invoiceNo: printButton.dataset.invoiceNumber,
        currency,
        shopName: String(shopSettings.shop_name || ''),
        shopPhone: String(shopSettings.shop_phone || ''),
        shopAddress: String(shopSettings.shop_address || ''),
        receiptTitle: String(shopSettings.receipt_title || ''),
        receiptFooter: String(shopSettings.receipt_footer || ''),
        paperSize: String(shopSettings.paper_size || '')
      });
      return;
    }

    if (event.target.closest('[data-close-modal]')) {
      const host = container.querySelector('[data-invoice-modal]');
      if (host) host.innerHTML = '';
      return;
    }

    if (event.target.matches('[data-modal-backdrop]')) {
      const host = container.querySelector('[data-invoice-modal]');
      if (host) host.innerHTML = '';
    }
  });

  container.addEventListener('change', async event => {
    const saleSelect = event.target.closest('[data-return-sale]');

    if (saleSelect) {
      await loadSaleItems(saleSelect.value, container);
      return;
    }

    const dateInput = event.target.closest('[data-date]');
    if (dateInput) {
      advancedDate = dateInput.value;
      activeFilter = 'advanced';
      refreshTable(container);
      return;
    }

    const qtyInput = event.target.closest('[data-return-qty]');
    if (qtyInput) {
      const id = Number(qtyInput.dataset.returnQty);
      const item = selectedSaleItems.find(
        line => Number(line.id) === id
      );

      if (!item) return;

      const available = Math.max(
        0,
        number(item.available ?? (number(item.qty) - number(item.returned)))
      );

      const value = Math.min(
        Math.max(0, parseNum(qtyInput.value)),
        available
      );

      if (value > 0) {
        quantities.set(id, value);
      } else {
        quantities.delete(id);
      }

      qtyInput.value = value > 0 ? quantityText(value) : '';

      const total = container.querySelector('[data-return-total]');
      if (total) total.textContent = moneyText(returnTotal());
    }
  });

  container.addEventListener('input', event => {
    const search = event.target.closest('[data-search]');

    if (search) {
      searchQuery = search.value;
      refreshTable(container);
      return;
    }

    const qtyInput = event.target.closest('[data-return-qty]');
    if (!qtyInput) return;

    const raw = qtyInput.value;
    const normalized = digits(raw.replace(/[^\d٠-٩۰-۹.,٫]/g, ''));

    if (normalized !== raw) qtyInput.value = normalized;
  });
}

export async function mount(container) {
  mountedContainer = container;

  try {
    await loadData(container);
  } catch (error) {
    if (error.name === 'AbortError') return;

    console.error('Misk invoices and returns:', error);

    if (mountedContainer === container) {
      container.innerHTML = `
        <div class="ir-panel" role="alert">
          تعذّر تحميل الفواتير والمرتجعات.
          <p>${escapeHtml(error.message)}</p>
        </div>
      `;
    }
  }
}

export function unmount() {
  requestController?.abort();
  requestController = null;
  mountedContainer = null;

  sales = [];
  returns = [];
  quantities = new Map();
  selectedSaleItems = [];
  selectedSaleId = '';

  activeFilter = 'all';
  searchQuery = '';
  advancedDate = '';
  busy = false;
}
