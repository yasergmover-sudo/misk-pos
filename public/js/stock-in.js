/* public/js/stock-in.js */

import { parseNum, initNumberInputs } from './number-input.js';
import { money, quantity } from './money.js';

const formatNumber = value => money(value);

const escapeHtml = value =>
  String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);

function maskExpiryDate(input) {
  input.addEventListener("input", () => {
    const digits = input.value.replace(/\D/g, "").slice(0, 8);

    let value = digits.slice(0, 2);

    if (digits.length > 2) {
      value += "/" + digits.slice(2, 4);
    }

    if (digits.length > 4) {
      value += "/" + digits.slice(4, 8);
    }

    input.value = value;
  });
}

function expiryDateToISO(value) {
  if (!value) return null;

  const match = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);

  if (!match) {
    throw new Error("تاريخ الصلاحية لازم يكون يوم/شهر/سنة");
  }

  const [, day, month, year] = match;

  const date = new Date(Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day)
  ));

  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)
  ) {
    throw new Error("تاريخ الصلاحية غير صحيح");
  }

  return `${year}-${month}-${day}`;
}

export function openStockInDialog({ product, currency = '', onSaved } = {}) {
  if (!product || product.id == null) {
    return Promise.reject(new Error('بيانات الصنف غير صالحة.'));
  }

  const currentQty = Math.max(0, Number(product.stock_qty) || 0);
  const oldCost = Math.max(
    0,
    Number(product.cost_per_unit ?? product.cost) || 0
  );
  const currencyLabel = escapeHtml(currency);

  return new Promise(resolve => {
    const overlay = document.createElement('div');

    overlay.className = 'stock-in-overlay';
    overlay.setAttribute('dir', 'rtl');

    overlay.innerHTML = `
      <section class="stock-in-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="stock-in-title">

        <header class="stock-in-header">
          <div>
            <h2 id="stock-in-title">إضافة مخزون</h2>
            <p>${escapeHtml(product.name)}</p>
          </div>
          <button type="button" class="stock-in-close"
            data-action="close" aria-label="إغلاق">×</button>
        </header>

        <div class="stock-in-body">
          <div class="stock-in-current">
            <div>
              <span>الكمية الحالية</span>
              <strong>${quantity(currentQty)} قطعة</strong>
            </div>
            <div>
              <span>التكلفة الحالية للوحدة</span>
              <strong>${formatNumber(oldCost)} ${currencyLabel}</strong>
            </div>
          </div>

          <form class="stock-in-form">
            <label class="stock-in-field">
              <span>الكمية المضافة</span>
              <input
                type="text"
                inputmode="decimal"
                dir="ltr"
                name="qty"
                placeholder="أدخل الكمية"
                required
              >
            </label>

            <label class="stock-in-field">
              <span>سعر شراء الوحدة</span>
              <input
                type="text"
                inputmode="decimal"
                dir="ltr"
                name="unit_cost"
                placeholder="أدخل سعر الشراء"
                required
              >
            </label>

            <label class="stock-in-field">
              <span>تاريخ الصلاحية (اختياري)</span>
              <input
                type="text"
                name="expiry_date"
                placeholder="يوم/شهر/سنة"
                inputmode="numeric"
                maxlength="10"
                autocomplete="off"
                dir="ltr"
              >
            </label>

            <div class="stock-in-preview" aria-live="polite">
              <div class="stock-in-preview-main">
                <span>التكلفة الجديدة</span>
                <strong data-preview-cost>—</strong>
              </div>
              <div class="stock-in-preview-old">
                كانت ${formatNumber(oldCost)} ${currencyLabel}
              </div>
              <div class="stock-in-preview-total">
                <span>إجمالي الشراء</span>
                <strong data-preview-total>—</strong>
              </div>
            </div>

            <div class="stock-in-error" role="alert"
              aria-live="assertive" hidden></div>

            <div class="stock-in-actions">
              <button type="submit" class="stock-in-save">
                حفظ الإضافة
              </button>
              <button type="button" class="stock-in-cancel"
                data-action="close">
                إلغاء
              </button>
            </div>
          </form>
        </div>
      </section>
    `;

    const form = overlay.querySelector('.stock-in-form');
    const qtyInput = form.elements.qty;
    const costInput = form.elements.unit_cost;
    const expiryInput = form.elements.expiry_date;

    maskExpiryDate(expiryInput);
    const previewCost = overlay.querySelector('[data-preview-cost]');
    const previewTotal = overlay.querySelector('[data-preview-total]');
    const errorBox = overlay.querySelector('.stock-in-error');
    const saveButton = overlay.querySelector('.stock-in-save');

    let closed = false;
    let busy = false;
    let stockInIdempotencyKey = null;
    const controller = new AbortController();

    function close(result = null) {
      if (closed) return;

      closed = true;
      controller.abort();

      document.removeEventListener('keydown', handleKeydown);
      overlay.removeEventListener('click', handleOverlayClick);
      form.removeEventListener('submit', handleSubmit);
      form.removeEventListener('input', updatePreview);

      overlay.remove();
      resolve(result);
    }

    function showError(message) {
      errorBox.textContent = message;
      errorBox.hidden = false;
    }

    function updatePreview() {
      const addQty = parseNum(qtyInput.value);
      const unitPrice = parseNum(costInput.value);

      if (
        qtyInput.value.trim() === '' ||
        costInput.value.trim() === '' ||
        !Number.isFinite(addQty) ||
        !Number.isFinite(unitPrice) ||
        addQty <= 0 ||
        unitPrice < 0
      ) {
        previewCost.textContent = '—';
        previewTotal.textContent = '—';
        return;
      }

      const totalQty = currentQty + addQty;

      const newCost = totalQty > 0
        ? Math.round(
            ((currentQty * oldCost + addQty * unitPrice) / totalQty) * 10000
          ) / 10000
        : 0;

      const purchaseTotal = addQty * unitPrice;

      previewCost.textContent =
        `${formatNumber(newCost)} ${currency}`;

      previewTotal.textContent =
        `${formatNumber(purchaseTotal)} ${currency}`;
    }

    function handleKeydown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    }

    function handleOverlayClick(event) {
      if (
        event.target === overlay ||
        event.target.closest('[data-action="close"]')
      ) {
        close();
      }
    }

    async function handleSubmit(event) {
      event.preventDefault();

      if (busy || closed) return;

      errorBox.hidden = true;

      const qty = parseNum(qtyInput.value);
      const unitCost = parseNum(costInput.value);
      const expiryInputValue = expiryInput.value.trim();

      if (!Number.isFinite(qty) || qty <= 0) {
        showError('أدخل كمية مضافة صحيحة أكبر من صفر.');
        qtyInput.focus();
        return;
      }

      if (!Number.isFinite(unitCost) || unitCost < 0) {
        showError('أدخل سعر شراء صحيحاً.');
        costInput.focus();
        return;
      }

      let expiryDate = null;

      if (expiryInputValue) {
        try {
          expiryDate = expiryDateToISO(expiryInputValue);
        } catch {
          showError('تاريخ الصلاحية غير صحيح. استخدم يوم/شهر/سنة.');
          expiryInput.focus();
          return;
        }
      }

      if (!stockInIdempotencyKey) {
        stockInIdempotencyKey = crypto.randomUUID();
      }

      busy = true;
      saveButton.disabled = true;
      saveButton.textContent = 'جارٍ الحفظ...';

      try {
        const payload = {
          qty,
          unit_cost: unitCost,
          idempotency_key: stockInIdempotencyKey
        };

        if (expiryDate) {
          payload.expiry_date = expiryDate;
        }

        const response = await fetch(
          `/api/products/${encodeURIComponent(product.id)}/stock-in`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json'
            },
            body: JSON.stringify(payload),
            signal: controller.signal
          }
        );

        let result = {};

        try {
          result = await response.json();
        } catch {
          result = {};
        }

        if (!response.ok) {
          throw new Error(
            result.message ||
            result.error ||
            `تعذر حفظ الإضافة (HTTP ${response.status})`
          );
        }

        if (typeof onSaved === 'function') {
          try {
            onSaved(result);
          } catch {
            // نجاح الحفظ لا يتغير بسبب خطأ في callback.
          }
        }

        close(result);
      } catch (error) {
        if (closed || error.name === 'AbortError') return;

        showError(`تعذر حفظ إضافة المخزون: ${error.message}`);

        busy = false;
        saveButton.disabled = false;
        saveButton.textContent = 'حفظ الإضافة';
      }
    }

    form.addEventListener('input', updatePreview);
    form.addEventListener('submit', handleSubmit);
    overlay.addEventListener('click', handleOverlayClick);
    document.addEventListener('keydown', handleKeydown);

    document.body.appendChild(overlay);
    initNumberInputs(overlay);

    qtyInput.focus();
  });
}