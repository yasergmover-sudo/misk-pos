import { parseNum } from '/js/number-input.js';
import { isManager } from '../js/role.js';
import { money as moneyText, headline, quantity, digits } from '../js/money.js';
// public/pages/expenses.js

let root = null;
let state = null;
let selectedCategory = '';
let amount = '';
let note = '';
let paymentMethod = 'cash';
let pendingDeleteId = null;
let busy = false;
let message = '';
let messageType = 'error';

const expenses = () =>
  Array.isArray(state?.expenses_today) ? state.expenses_today : [];

const categories = () =>
  Array.isArray(state?.expense_categories) ? state.expense_categories : [];

const currency = () => state?.settings?.currency || '';

const number = value => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const formatMoney = value => headline(number(value));

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
})[ch]);

const money = value =>
  `${formatMoney(value)} ${escapeHTML(currency())}`;

const totalExpenses = () =>
  expenses().reduce((sum, item) => sum + number(item.amount), 0);

function formatTime(value) {
  if (!value) return '—';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(date);
}

function render() {
  if (!root) return;

  const list = expenses();
  const total = totalExpenses();
  const categoryList = categories();

  if (!categoryList.some(item => item.name === selectedCategory)) {
    selectedCategory = categoryList[0]?.name || '';
  }

  root.innerHTML = `
    <main class="expenses-page" dir="rtl">

      <header class="expenses-header">
        <div class="expenses-heading">
          <h1>المصاريف</h1>
          <p>متابعة مصاريف اليوم وتسجيل المصروفات</p>
        </div>

        <div class="expenses-total-card">
          <span>إجمالي مصاريف اليوم</span>
          <strong>${money(total)}</strong>
          <small>${formatMoney(list.length)} عملية</small>
        </div>
      </header>

      <section class="expenses-card expenses-form-card">
        <div class="expenses-section-heading">
          <h2>إضافة مصروف</h2>
        </div>

        <div class="expenses-category-label">نوع المصروف</div>

        <div class="expenses-categories" role="group" aria-label="أنواع المصروفات">
          ${categoryList.length ? categoryList.map(category => `
            <button
              type="button"
              class="expenses-category-chip ${selectedCategory === category.name ? 'active' : ''}"
              data-action="category"
              data-category="${escapeHTML(category.name)}"
              aria-pressed="${selectedCategory === category.name}"
              ${busy ? 'disabled' : ''}
            >
              ${escapeHTML(category.name)}
            </button>
          `).join('') : `
            <div class="expenses-empty-inline">
              لا توجد أنواع مصروفات متاحة.
            </div>
          `}
        </div>

        <form class="expenses-form" data-role="expense-form">
          <label class="expenses-field">
            <span>المبلغ</span>
            <input
              type="text"
              inputmode="decimal"
              dir="ltr"
              name="amount"
              placeholder="0"
              value="${escapeHTML(amount)}"
              required
              ${busy ? 'disabled' : ''}
            >
          </label>

          <div class="expenses-field">
            <span>طريقة الدفع</span>
            <div class="expenses-payment" role="group" aria-label="طريقة الدفع">
              <button
                type="button"
                class="expenses-payment-option ${paymentMethod === 'cash' ? 'is-active' : ''}"
                data-action="payment-method"
                data-method="cash"
                aria-pressed="${paymentMethod === 'cash' ? 'true' : 'false'}"
                ${busy ? 'disabled' : ''}
              >كاش</button>
              <button
                type="button"
                class="expenses-payment-option ${paymentMethod === 'transfer' ? 'is-active' : ''}"
                data-action="payment-method"
                data-method="transfer"
                aria-pressed="${paymentMethod === 'transfer' ? 'true' : 'false'}"
                ${busy ? 'disabled' : ''}
              >تحويل</button>
            </div>
          </div>

          <label class="expenses-field">
            <span>ملاحظة</span>
            <textarea
              name="note"
              rows="3"
              maxlength="1000"
              placeholder="تفاصيل المصروف..."
              ${busy ? 'disabled' : ''}
            >${escapeHTML(note)}</textarea>
          </label>

          <button
            type="submit"
            class="expenses-primary expenses-add-button"
            ${busy || !selectedCategory ? 'disabled' : ''}
          >
            ${busy ? 'جارٍ الحفظ...' : 'إضافة المصروف'}
          </button>
        </form>
      </section>

      <section class="expenses-card expenses-list-card">
        <div class="expenses-section-heading">
          <h2>مصاريف النهارده</h2>
          <span class="expenses-count">${formatMoney(list.length)} مصروف</span>
        </div>

        ${list.length ? `
          <div class="expenses-list">
            ${list.map(item => `
              <article class="expenses-row ${pendingDeleteId === item.id ? 'confirming' : ''}"
                data-expense-id="${escapeHTML(item.id)}">

                <div class="expenses-row-main">
                  <div class="expenses-row-top">
                    <span class="expenses-type">
                      ${escapeHTML(item.category)}
                    </span>
                    <time class="expenses-time">
                      ${escapeHTML(formatTime(item.at))}
                    </time>
                  </div>

                  <p class="expenses-note">
                    ${item.note ? escapeHTML(item.note) : 'بدون ملاحظة'}
                  </p>
                </div>

                <div class="expenses-row-side">
                  <strong class="expenses-amount">
                    ${money(item.amount)}
                    <span class="expenses-method">${item.payment_method === 'transfer' ? 'تحويل' : 'كاش'}</span>
                  </strong>

                  ${isManager() ? (pendingDeleteId === item.id ? `
                    <div class="expenses-delete-confirm">
                      <span>تأكيد الحذف؟</span>
                      <button
                        type="button"
                        class="expenses-confirm-delete"
                        data-action="confirm-delete"
                        data-id="${escapeHTML(item.id)}"
                        ${busy ? 'disabled' : ''}
                      >تأكيد</button>
                      <button
                        type="button"
                        class="expenses-cancel-delete"
                        data-action="cancel-delete"
                      >إلغاء</button>
                    </div>
                  ` : `
                    <button
                      type="button"
                      class="expenses-delete-button"
                      data-action="delete"
                      data-id="${escapeHTML(item.id)}"
                      ${busy ? 'disabled' : ''}
                      aria-label="حذف المصروف"
                    >
                      حذف
                    </button>
                  `) : ""}
                </div>

              </article>
            `).join('')}
          </div>
        ` : `
          <div class="expenses-empty">
            <span class="expenses-empty-title">لا توجد مصاريف مسجلة اليوم</span>
            <span>المصاريف التي تضيفها هتظهر هنا.</span>
          </div>
        `}
      </section>

      ${message ? `
        <div class="expenses-message ${messageType}" role="alert">
          ${escapeHTML(message)}
        </div>
      ` : ''}

    </main>
  `;
}

async function reloadState() {
  const response = await fetch('/api/state', {
    headers: {
      Accept: 'application/json'
    }
  });

  if (!response.ok) {
    throw new Error(`تعذر تحميل البيانات (${response.status})`);
  }

  state = await response.json();
}

async function addExpense(event) {
  event.preventDefault();

  if (busy) return;

  const form = event.target.closest('form');
  if (!form) return;
  const formData = new FormData(form);

  amount = String(formData.get('amount') || '').trim();
  note = String(formData.get('note') || '').trim();

  const parsedAmount = parseNum(amount);

  if (!selectedCategory) {
    showMessage('اختر نوع المصروف أولاً.');
    return;
  }

  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    showMessage('أدخل مبلغاً صحيحاً أكبر من صفر.');
    return;
  }

  busy = true;
  message = '';
  render();

  try {
    const response = await fetch('/api/expenses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        category: selectedCategory,
        amount: parsedAmount,
        note,
        payment_method: paymentMethod
      })
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      const code = body?.error;
      throw new Error(
        code === 'no_open_shift' ? 'مفيش وردية مفتوحة — افتح وردية الأول عشان تسجل مصروف كاش.' :
        code === 'invalid_payment_method' ? 'طريقة الدفع غير صحيحة.' :
        code === 'invalid_expense' ? 'المبلغ أو النوع غير صحيح.' :
        `حصل خطأ (${response.status})`
      );
    }

    amount = '';
    note = '';
    paymentMethod = 'cash';
    pendingDeleteId = null;

    await reloadState();

    busy = false;
    message = 'تمت إضافة المصروف بنجاح.';
    messageType = 'success';
    render();

  } catch (error) {
    busy = false;
    showMessage(`تعذرت إضافة المصروف: ${error.message}`);
  }
}

async function deleteExpense(id) {
  if (busy || id == null) return;

  busy = true;
  message = '';
  render();

  try {
    const response = await fetch(
      `/api/expenses/${encodeURIComponent(String(id))}`,
      {
        method: 'DELETE',
        headers: {
          Accept: 'application/json'
        }
      }
    );

    const result = await readResponse(response);

    if (!response.ok) {
      throw new Error(
        result.message || result.error || `HTTP ${response.status}`
      );
    }

    pendingDeleteId = null;

    await reloadState();

    busy = false;
    message = 'تم حذف المصروف.';
    messageType = 'success';
    render();

  } catch (error) {
    busy = false;
    showMessage(`تعذر حذف المصروف: ${error.message}`);
  }
}

async function readResponse(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

function showMessage(text) {
  message = text;
  messageType = 'error';
  render();
}

function handleClick(event) {
  const button = event.target.closest('[data-action]');

  if (!button || !root?.contains(button) || busy) return;

  const action = button.dataset.action;

  if (action === 'category') {
    selectedCategory = button.dataset.category;
    message = '';
    render();
    return;
  }

  if (action === 'payment-method') {
    paymentMethod = button.dataset.method === 'transfer' ? 'transfer' : 'cash';
    message = '';
    render();
    return;
  }

  if (action === 'delete') {
    pendingDeleteId = button.dataset.id;
    render();
    return;
  }

  if (action === 'cancel-delete') {
    pendingDeleteId = null;
    render();
    return;
  }

  if (action === 'confirm-delete') {
    deleteExpense(button.dataset.id);
  }
}

function handleInput(event) {
  const target = event.target;

  if (target.name === 'amount') {
    amount = target.value;
  }

  if (target.name === 'note') {
    note = target.value;
  }
}

function handleSubmit(event) {
  const form = event.target.closest('form');
  if (!form || !form.matches('[data-role="expense-form"]')) return;
  addExpense(event);
}

export function mount(container, initialState) {
  unmount();

  root = container;
  state = initialState || {};

  selectedCategory = categories()[0]?.name || '';
  amount = '';
  note = '';
  pendingDeleteId = null;
  busy = false;
  message = '';
  messageType = 'error';

  root.addEventListener('click', handleClick);
  root.addEventListener('input', handleInput);
  root.addEventListener('submit', handleSubmit);

  render();

  if (!initialState) {
    reloadState()
      .then(() => { if (root) render(); })
      .catch(() => {
        if (!root) return;
        root.innerHTML = `
          <section class="page-error" role="alert">
            <p>تعذّر تحميل بيانات المصاريف. تحقق من الاتصال وأعد المحاولة.</p>
            <button type="button" data-retry="1">إعادة المحاولة</button>
          </section>
        `;
        root.querySelector('[data-retry]')?.addEventListener('click', () => {
          if (root === container) mount(container, null);
        });
      });
  }
}

export function unmount() {
  if (root) {
    root.removeEventListener('click', handleClick);
    root.removeEventListener('input', handleInput);
    root.removeEventListener('submit', handleSubmit);
    root.innerHTML = '';
  }

  root = null;
  state = null;
  selectedCategory = '';
  amount = '';
  note = '';
  pendingDeleteId = null;
  busy = false;
  message = '';
}
