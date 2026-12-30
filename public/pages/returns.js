'use strict';

import { toArabicDigits, parseNum } from '../js/number-input.js';

let mountedContainer = null;
let requestController = null;
let sales = [];
let returns = [];
let currency = '';
let selectedSaleId = '';
let quantities = new Map();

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
  const rounded = Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  return toArabicDigits(rounded.toFixed(2).replace(/\.00$/, ''));
}

function quantity(value) {
  return toArabicDigits(
    String(Math.round((Number(value) + Number.EPSILON) * 1000) / 1000)
  );
}

function timeLabel(iso) {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      hour: '2-digit',
      minute: '2-digit'
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

function invoiceNumberMap() {
  const ascending = [...sales].sort(
    (a, b) => new Date(a.at) - new Date(b.at)
  );

  const map = new Map();
  ascending.forEach((sale, index) => {
    map.set(sale.id, String(index + 1).padStart(3, '0'));
  });

  return map;
}

function saleLabel(sale, numbers) {
  const number = numbers.get(sale.id) || '001';
  return `فاتورة #${toArabicDigits(number)} · ${timeLabel(sale.at)} · ${money(sale.total)} ${currency}`;
}

function selectedSale() {
  return sales.find(sale => sale.id === selectedSaleId) || null;
}

function totalForSelected() {
  const sale = selectedSale();
  if (!sale) return 0;

  let total = 0;

  for (const item of sale.items) {
    const qty = quantities.get(item.id) || 0;
    if (qty > 0) total += qty * Number(item.price || 0);
  }

  return Math.round((total + Number.EPSILON) * 100) / 100;
}

function renderSaleOptions(numbers) {
  if (!sales.length) {
    return '<option value="">مفيش فواتير مسجلة</option>';
  }

  const options = sales
    .map(sale => `<option value="${escapeHtml(sale.id)}"${sale.id === selectedSaleId ? ' selected' : ''}>${escapeHtml(saleLabel(sale, numbers))}</option>`)
    .join('');

  return `<option value="">اختر الفاتورة</option>${options}`;
}

function renderItems() {
  const sale = selectedSale();

  if (!sale) {
    return '<p class="returns-hint">اختار فاتورة عشان تظهر بنودها.</p>';
  }

  const rows = sale.items
    .map(item => {
      const available = Number(item.available ?? item.qty);
      const value = quantities.get(item.id) || 0;

      return `
        <tr class="${available <= 0 ? 'is-done' : ''}">
          <td data-label="الصنف" class="returns-name">${escapeHtml(item.name)}</td>
          <td data-label="المباع" class="num">${quantity(item.qty)}${item.unit_label ? ` ${escapeHtml(item.unit_label)}` : ''}</td>
          <td data-label="رجع قبل كده" class="num">${quantity(item.returned || 0)}</td>
          <td data-label="المتاح" class="num">${quantity(available)}</td>
          <td data-label="السعر" class="num">${money(item.price)} ${escapeHtml(currency)}</td>
          <td data-label="الكمية المرتجعة">
            <input
              type="text"
              inputmode="decimal"
              class="returns-qty"
              data-return-qty="${item.id}"
              value="${value > 0 ? quantity(value) : ''}"
              placeholder="٠"
              ${available <= 0 ? 'disabled' : ''}
              aria-label="الكمية المرتجعة من ${escapeHtml(item.name)}"
            >
          </td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="returns-table-wrap">
      <table class="returns-table">
        <thead>
          <tr>
            <th scope="col">الصنف</th>
            <th scope="col" class="num">المباع</th>
            <th scope="col" class="num">رجع قبل كده</th>
            <th scope="col" class="num">المتاح</th>
            <th scope="col" class="num">السعر</th>
            <th scope="col" class="num">الكمية المرتجعة</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function renderReturns() {
  if (!returns.length) {
    return '<p class="returns-hint">مفيش مرتجعات مسجلة.</p>';
  }

  return `
    <ul class="returns-list">
      ${returns
        .map(item => `
          <li class="returns-item">
            <div class="returns-item-head">
              <strong>${money(item.total)} ${escapeHtml(currency)}</strong>
              <span>${timeLabel(item.at)}</span>
            </div>
            <p class="returns-item-items">${item.items
              .map(line => `${escapeHtml(line.name)} × ${quantity(line.qty)}`)
              .join('، ')}</p>
            <p class="returns-item-reason">السبب: ${escapeHtml(item.reason)}</p>
          </li>
        `)
        .join('')}
    </ul>
  `;
}

function render(container) {
  const numbers = invoiceNumberMap();

  container.innerHTML = `
    <section class="returns-page" aria-labelledby="returns-title">
      <header class="page-heading">
        <div>
          <h1 id="returns-title">المرتجعات</h1>
          <p>سجّل مرتجع من فاتورة قديمة — المخزون بيرجع والمبيعات بتنقص.</p>
        </div>
      </header>

      <section class="returns-panel">
        <h2>مرتجع جديد</h2>

        <label class="returns-field">
          <span>الفاتورة</span>
          <select data-returns-sale>${renderSaleOptions(numbers)}</select>
        </label>

        <div data-returns-items>${renderItems()}</div>

        <label class="returns-field">
          <span>سبب المرتجع</span>
          <textarea data-returns-reason rows="2" placeholder="مثال: الصنف مكسور / العميل غيّر رأيه"></textarea>
        </label>

        <div class="returns-actions">
          <p class="returns-total">إجمالي المرتجع: <strong data-returns-total>${money(totalForSelected())}</strong> ${escapeHtml(currency)}</p>
          <button type="button" class="returns-submit" data-returns-submit>تسجيل المرتجع</button>
        </div>

        <p class="returns-message" data-returns-message role="status" aria-live="polite"></p>
      </section>

      <section class="returns-panel">
        <h2>آخر المرتجعات</h2>
        <div data-returns-list>${renderReturns()}</div>
      </section>
    </section>
  `;
}

function setMessage(container, text, kind) {
  const box = container.querySelector('[data-returns-message]');
  if (!box) return;
  box.textContent = text || '';
  box.dataset.kind = kind || '';
}

async function submit(container) {
  const sale = selectedSale();

  if (!sale) {
    setMessage(container, 'اختار فاتورة الأول.', 'error');
    return;
  }

  const reason = container.querySelector('[data-returns-reason]')?.value.trim() || '';

  if (!reason) {
    setMessage(container, 'اكتب سبب المرتجع.', 'error');
    return;
  }

  const items = [];

  for (const [saleItemId, qty] of quantities) {
    if (qty > 0) {
      items.push({ sale_item_id: Number(saleItemId), qty });
    }
  }

  if (!items.length) {
    setMessage(container, 'حدّد كمية في بند واحد على الأقل.', 'error');
    return;
  }

  const button = container.querySelector('[data-returns-submit]');
  if (button) button.disabled = true;
  setMessage(container, 'جارٍ التسجيل...', '');

  try {
    const response = await fetch('/api/returns', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sale_id: sale.id,
        reason,
        items
      })
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      if (response.status === 409 && body?.error === 'invalid_return_qty') {
        throw new Error(
          `الكمية أكبر من المتاح في «${body.name}» (المتاح ${quantity(body.available)})`
        );
      }

      const code = body?.error;
      throw new Error(
        code === 'invalid_reason' ? 'سبب المرتجع غير صالح.'
          : code === 'sale_not_found' ? 'الفاتورة مش موجودة.'
            : `حصل خطأ (${response.status})`
      );
    }

    quantities = new Map();
    setMessage(container, 'تم تسجيل المرتجع ورجع للمخزون.', 'success');
    await mount(container, null);
    setMessage(container, 'تم تسجيل المرتجع ورجع للمخزون.', 'success');
  } catch (error) {
    setMessage(container, error.message, 'error');

    if (button) button.disabled = false;
  }
}

export async function mount(container) {
  mountedContainer = container;

  if (requestController) requestController.abort();

  const controller = new AbortController();
  requestController = controller;

  container.innerHTML = `
    <div class="page-loading" role="status" aria-live="polite">
      جاري تحميل المرتجعات...
    </div>
  `;

  try {
    const [salesResponse, returnsResponse] = await Promise.all([
      fetch('/api/sales?limit=20', { signal: controller.signal }),
      fetch('/api/returns?limit=20', { signal: controller.signal })
    ]);

    if (!salesResponse.ok || !returnsResponse.ok) {
      throw new Error('تعذّر تحميل بيانات المرتجعات.');
    }

    const salesBody = await salesResponse.json();
    const returnsBody = await returnsResponse.json();

    sales = Array.isArray(salesBody.sales) ? salesBody.sales : [];
    returns = Array.isArray(returnsBody.returns) ? returnsBody.returns : [];

    const stateResponse = await fetch('/api/state', { signal: controller.signal });

    if (stateResponse.ok) {
      const state = await stateResponse.json();
      currency = state?.settings?.currency || '';
    }

    if (selectedSaleId && !sales.some(sale => sale.id === selectedSaleId)) {
      selectedSaleId = '';
      quantities = new Map();
    }

    render(container);

    if (container.dataset.returnsBound !== 'true') {
      container.dataset.returnsBound = 'true';

      container.addEventListener('change', event => {
        const select = event.target.closest('[data-returns-sale]');

        if (select) {
          selectedSaleId = select.value;
          quantities = new Map();
          render(container);
          return;
        }

        const qtyInput = event.target.closest('[data-return-qty]');

        if (qtyInput) {
          const id = Number(qtyInput.dataset.returnQty);
          const sale = selectedSale();
          const item = sale?.items.find(line => Number(line.id) === id);
          const available = Number(item?.available ?? item?.qty ?? 0);
          const value = Math.min(parseNum(qtyInput.value), available);

          if (value > 0) {
            quantities.set(id, value);
          } else {
            quantities.delete(id);
          }

          qtyInput.value = value > 0 ? quantity(value) : '';

          const totalBox = container.querySelector('[data-returns-total]');
          if (totalBox) totalBox.textContent = money(totalForSelected());
        }
      });

      container.addEventListener('input', event => {
        const qtyInput = event.target.closest('[data-return-qty]');
        if (!qtyInput) return;

        const raw = qtyInput.value;
        const digits = toArabicDigits(raw.replace(/[^\d٠-٩.٫]/g, ''));
        if (digits !== raw) qtyInput.value = digits;
      });

      container.addEventListener('click', event => {
        if (event.target.closest('[data-returns-submit]')) {
          submit(container);
        }
      });
    }
  } catch (error) {
    if (error.name === 'AbortError') return;

    console.error('Misk returns:', error);

    if (mountedContainer === container) {
      container.innerHTML = `
        <div class="returns-error" role="alert">
          تعذّر تحميل المرتجعات.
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
  sales = [];
  returns = [];
  quantities = new Map();
  selectedSaleId = '';
}
