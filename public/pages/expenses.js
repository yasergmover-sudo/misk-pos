import { parseNum } from '/js/number-input.js';
import { isManager } from '../js/role.js';
import { money as moneyText, headline, quantity, digits } from '../js/money.js';
// public/pages/expenses.js

let root = null;
let state = null;

let items = [];
let categories = [];
let listLoading = false;
let listError = '';
let listTotal = 0;
let rangeFrom = '';
let rangeTo = '';

let selectedCategory = '';
let amount = '';
let note = '';
let paymentMethod = 'cash';
let expenseDate = '';

let editingId = null;
let editDraft = null;

let categoriesOpen = false;
let categoryDraft = '';
let categoryBusy = false;

let pendingDeleteId = null;
let busy = false;
let message = '';
let messageType = 'error';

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

const money = value => `${formatMoney(value)} ${escapeHTML(currency())}`;

function todayIso() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);

  return parts;
}

function formatTime(value) {
  if (!value) return '—';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return String(value);

  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(date);
}

function formatDay(value) {
  if (!value) return '';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return '';

  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Africa/Cairo'
  }).format(date);
}

function isoDay(value) {
  if (!value) return '';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return '';

  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

const activeCategories = () => categories.filter(item => number(item.active) === 1);

const canManage = () => isManager();

/* ===== الشكل ===== */

function renderCategoryChips() {
  const list = activeCategories();

  if (!list.length) {
    return `<div class="expenses-empty-inline">لا توجد أنواع مصروفات متاحة.</div>`;
  }

  return list.map(category => `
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
  `).join('');
}

function renderAddForm() {
  const reason = !selectedCategory
    ? 'اختر نوع المصروف الأول.'
    : (!amount || parseNum(amount) <= 0 ? 'اكتب مبلغ أكبر من صفر.' : '');

  return `
    <form class="expenses-form" data-role="expense-form" novalidate>
      <label class="expenses-field">
        <span>المبلغ</span>
        <input
          type="text"
          inputmode="decimal"
          dir="ltr"
          name="amount"
          placeholder="0"
          value="${escapeHTML(amount)}"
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
        <span>تاريخ المصروف</span>
        <input
          type="date"
          name="date"
          dir="ltr"
          max="${todayIso()}"
          value="${escapeHTML(expenseDate)}"
          ${busy ? 'disabled' : ''}
        >
      </label>

      <label class="expenses-field expenses-field-wide">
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
        ${busy || !!reason ? 'disabled' : ''}
      >
        ${busy ? 'جارٍ الحفظ...' : 'إضافة المصروف'}
      </button>

      <p class="expenses-hint" data-role="add-hint">${escapeHTML(reason)}</p>
    </form>
  `;
}

function renderEditForm(item) {
  const draft = editDraft || {};

  return `
    <form class="expenses-edit-form" data-role="expense-edit-form" data-id="${escapeHTML(item.id)}" novalidate>
      <div class="expenses-edit-grid">
        <label class="expenses-field">
          <span>المبلغ</span>
          <input type="text" inputmode="decimal" dir="ltr" name="amount"
            value="${escapeHTML(draft.amount ?? item.amount)}">
        </label>

        <label class="expenses-field">
          <span>نوع المصروف</span>
          <select name="category">
            ${categories.map(category => `
              <option value="${escapeHTML(category.name)}"
                ${String(draft.category ?? item.category) === category.name ? 'selected' : ''}>
                ${escapeHTML(category.name)}${number(category.active) === 1 ? '' : ' (موقوف)'}
              </option>
            `).join('')}
          </select>
        </label>

        <label class="expenses-field">
          <span>طريقة الدفع</span>
          <select name="payment_method">
            <option value="cash" ${(draft.payment_method ?? item.payment_method) === 'cash' ? 'selected' : ''}>كاش</option>
            <option value="transfer" ${(draft.payment_method ?? item.payment_method) === 'transfer' ? 'selected' : ''}>تحويل</option>
          </select>
        </label>

        <label class="expenses-field">
          <span>التاريخ</span>
          <input type="date" dir="ltr" name="date" max="${todayIso()}"
            value="${escapeHTML(draft.date ?? isoDay(item.at))}">
        </label>

        <label class="expenses-field expenses-field-wide">
          <span>ملاحظة</span>
          <textarea name="note" rows="2" maxlength="1000">${escapeHTML(draft.note ?? item.note ?? '')}</textarea>
        </label>
      </div>

      <div class="expenses-edit-actions">
        <button type="submit" class="expenses-primary" ${busy ? 'disabled' : ''}>حفظ التعديل</button>
        <button type="button" class="expenses-secondary" data-action="cancel-edit">إلغاء</button>
      </div>
    </form>
  `;
}

function renderRow(item) {
  const editing = String(editingId) === String(item.id);

  return `
    <article class="expenses-row ${String(pendingDeleteId) === String(item.id) ? 'confirming' : ''} ${editing ? 'is-editing' : ''}"
      data-expense-id="${escapeHTML(item.id)}">

      <div class="expenses-row-main">
        <div class="expenses-row-top">
          <span class="expenses-type">${escapeHTML(item.category)}</span>
          <time class="expenses-time" dir="ltr">
            ${escapeHTML(formatTime(item.at))} · ${escapeHTML(formatDay(item.at))}
          </time>
        </div>

        <p class="expenses-note">${item.note ? escapeHTML(item.note) : 'بدون ملاحظة'}</p>
      </div>

      <div class="expenses-row-side">
        <strong class="expenses-amount">
          ${money(item.amount)}
          <span class="expenses-method">${item.payment_method === 'transfer' ? 'تحويل' : 'كاش'}</span>
        </strong>

        ${canManage() ? (String(pendingDeleteId) === String(item.id) ? `
          <div class="expenses-delete-confirm">
            <span>تأكيد الحذف؟</span>
            <button type="button" class="expenses-confirm-delete" data-action="confirm-delete"
              data-id="${escapeHTML(item.id)}" ${busy ? 'disabled' : ''}>تأكيد</button>
            <button type="button" class="expenses-cancel-delete" data-action="cancel-delete">إلغاء</button>
          </div>
        ` : `
          <div class="expenses-row-actions">
            <button type="button" class="expenses-edit-button" data-action="edit"
              data-id="${escapeHTML(item.id)}" ${busy ? 'disabled' : ''}>تعديل</button>
            <button type="button" class="expenses-delete-button" data-action="delete"
              data-id="${escapeHTML(item.id)}" ${busy ? 'disabled' : ''}
              aria-label="حذف المصروف">حذف</button>
          </div>
        `) : ''}
      </div>

      ${editing ? renderEditForm(item) : ''}
    </article>
  `;
}

function renderList() {
  if (listLoading) {
    return `<div class="expenses-empty" role="status">جاري تحميل المصاريف...</div>`;
  }

  if (listError) {
    return `
      <div class="expenses-empty" role="alert">
        <span class="expenses-empty-title">${escapeHTML(listError)}</span>
        <button type="button" class="expenses-secondary" data-action="retry">إعادة المحاولة</button>
      </div>
    `;
  }

  if (!items.length) {
    return `
      <div class="expenses-empty">
        <span class="expenses-empty-title">مفيش مصاريف في الفترة دي</span>
        <span>المصاريف التي تضيفها هتظهر هنا.</span>
      </div>
    `;
  }

  return `<div class="expenses-list">${items.map(renderRow).join('')}</div>`;
}

function renderCategoriesPanel() {
  if (!canManage() || !categoriesOpen) return '';

  return `
    <section class="expenses-card expenses-categories-card">
      <div class="expenses-section-heading">
        <h2>أنواع المصروفات</h2>
        <button type="button" class="expenses-secondary" data-action="categories-close">إغلاق</button>
      </div>

      <form class="expenses-category-add" data-role="category-add-form" novalidate>
        <input type="text" name="name" maxlength="60" placeholder="اسم نوع جديد"
          value="${escapeHTML(categoryDraft)}" ${categoryBusy ? 'disabled' : ''}>
        <button type="submit" class="expenses-primary" ${categoryBusy ? 'disabled' : ''}>إضافة</button>
      </form>

      <div class="expenses-category-list">
        ${categories.map(category => `
          <div class="expenses-category-row" data-category-id="${escapeHTML(category.id)}">
            <span class="expenses-category-name">${escapeHTML(category.name)}</span>
            <span class="expenses-category-uses">${digits(String(category.uses || 0))} مصروف</span>
            <button type="button" class="expenses-secondary" data-action="category-toggle"
              data-id="${escapeHTML(category.id)}"
              data-active="${number(category.active) === 1 ? '0' : '1'}"
              ${categoryBusy ? 'disabled' : ''}>
              ${number(category.active) === 1 ? 'إيقاف' : 'تشغيل'}
            </button>
            <button type="button" class="expenses-secondary" data-action="category-rename"
              data-id="${escapeHTML(category.id)}" ${categoryBusy ? 'disabled' : ''}>تغيير الاسم</button>
            <button type="button" class="expenses-delete-button" data-action="category-delete"
              data-id="${escapeHTML(category.id)}" ${categoryBusy ? 'disabled' : ''}>حذف</button>
          </div>
        `).join('')}
      </div>
    </section>
  `;
}

function render() {
  if (!root) return;

  const categoryNames = categories.map(item => item.name);

  if (!categoryNames.includes(selectedCategory)) {
    selectedCategory = activeCategories()[0]?.name || '';
  }

  root.innerHTML = `
    <section class="expenses-page" dir="rtl">

      <header class="expenses-header">
        <div class="expenses-heading">
          <h1>المصاريف</h1>
          <p>متابعة المصاريف وتسجيلها</p>
        </div>

        <div class="expenses-total-card">
          <span>إجمالي الفترة</span>
          <strong>${money(listTotal)}</strong>
          <small>${formatMoney(items.length)} عملية</small>
        </div>
      </header>

      <section class="expenses-card expenses-form-card">
        <div class="expenses-section-heading">
          <h2>إضافة مصروف</h2>
          ${canManage() ? `
            <button type="button" class="expenses-secondary" data-action="categories-open">
              أنواع المصروفات
            </button>
          ` : ''}
        </div>

        <div class="expenses-category-label">نوع المصروف</div>

        <div class="expenses-categories" role="group" aria-label="أنواع المصروفات">
          ${renderCategoryChips()}
        </div>

        ${renderAddForm()}
      </section>

      ${renderCategoriesPanel()}

      <section class="expenses-card expenses-list-card">
        <div class="expenses-section-heading">
          <h2>المصاريف</h2>
          <div class="expenses-range">
            <label class="expenses-range-field">
              <span>من</span>
              <input type="date" dir="ltr" data-role="range-from" value="${escapeHTML(rangeFrom)}">
            </label>
            <label class="expenses-range-field">
              <span>إلى</span>
              <input type="date" dir="ltr" data-role="range-to" value="${escapeHTML(rangeTo)}">
            </label>
            <button type="button" class="expenses-secondary" data-action="range-today">النهارده</button>
          </div>
        </div>

        ${renderList()}
      </section>

      ${message ? `
        <div class="expenses-message ${messageType}" role="alert">
          ${escapeHTML(message)}
        </div>
      ` : ''}

    </section>
  `;
}

/* ===== البيانات ===== */

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

function errorText(code, status) {
  const messages = {
    forbidden: 'مش مسموح لك بتسجيل المصروفات.',
    invalid_category: 'نوع المصروف مش موجود. اختار نوع من الليستة.',
    amount_too_large: 'المبلغ أكبر من الحد المسموح (999,999).',
    invalid_expense: 'المبلغ أو النوع غير صحيح.',
    future_date: 'مينفعش تسجّل مصروف بتاريخ في المستقبل.',
    invalid_date: 'التاريخ غير صحيح.',
    no_open_shift: 'مفيش وردية مفتوحة — افتح وردية الأول عشان تسجل مصروف كاش.',
    shift_closed: 'الوردية اتقفلت، مينفعش يتعدّل أو يتحذف مصروف كاش مرتبط بيها.',
    duplicate_category: 'النوع ده موجود بالفعل.',
    category_in_use: 'مينفعش تحذف نوع مستخدم في مصاريف. أوقفه بدل الحذف.',
    invalid_name: 'اكتب اسم النوع.',
    not_found: 'المصروف مش موجود.'
  };

  if (messages[code]) return messages[code];

  return `حصل خطأ (${status})`;
}

async function loadCategories() {
  try {
    const response = await fetch('/api/expense-categories', {
      headers: { Accept: 'application/json' }
    });

    if (!response.ok) return;

    const body = await readJson(response);

    if (Array.isArray(body.categories)) {
      categories = body.categories;
    }
  } catch {
    /* الليستة بتفضل زي ما هي */
  }
}

async function loadExpenses() {
  listLoading = true;
  listError = '';
  render();

  try {
    const params = new URLSearchParams();

    if (rangeFrom) params.set('from', rangeFrom);
    if (rangeTo) params.set('to', rangeTo);

    const response = await fetch(`/api/expenses?${params.toString()}`, {
      headers: { Accept: 'application/json' }
    });

    const body = await readJson(response);

    if (!response.ok) {
      listError = errorText(body.error, response.status);
      items = [];
      listTotal = 0;
    } else {
      items = Array.isArray(body.expenses) ? body.expenses : [];
      listTotal = number(body.total);
      rangeFrom = body.from || rangeFrom;
      rangeTo = body.to || rangeTo;
    }
  } catch {
    listError = 'تعذر تحميل المصاريف. تحقق من الاتصال وأعد المحاولة.';
  } finally {
    listLoading = false;
    render();
  }
}

/* ===== الأفعال ===== */

async function submitExpense(event) {
  event.preventDefault();

  if (busy) return;

  const form = event.target.closest('form');
  if (!form) return;

  const formData = new FormData(form);

  amount = String(formData.get('amount') || '').trim();
  note = String(formData.get('note') || '').trim();
  expenseDate = String(formData.get('date') || '').trim();

  const parsedAmount = parseNum(amount);

  if (!selectedCategory) {
    showMessage('اختر نوع المصروف أولاً.');
    return;
  }

  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    showMessage('أدخل مبلغاً صحيحاً أكبر من صفر.');
    return;
  }

  if (parsedAmount > 999999) {
    showMessage('المبلغ أكبر من الحد المسموح (999,999).');
    return;
  }

  if (expenseDate && expenseDate > todayIso()) {
    showMessage('مينفعش تسجّل مصروف بتاريخ في المستقبل.');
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
        payment_method: paymentMethod,
        date: expenseDate || todayIso()
      })
    });

    const body = await readJson(response);

    if (!response.ok) {
      throw new Error(errorText(body?.error, response.status));
    }

    amount = '';
    note = '';
    paymentMethod = 'cash';
    expenseDate = todayIso();
    pendingDeleteId = null;

    busy = false;
    message = 'تمت إضافة المصروف بنجاح.';
    messageType = 'success';

    await Promise.all([loadCategories(), loadExpenses()]);
  } catch (error) {
    busy = false;
    showMessage(`تعذرت إضافة المصروف: ${error.message}`);
  }
}

async function submitEdit(event) {
  event.preventDefault();

  if (busy || editingId == null) return;

  const form = event.target.closest('form');
  if (!form) return;

  const formData = new FormData(form);

  const amountValue = String(formData.get('amount') || '').trim();
  const parsedAmount = parseNum(amountValue);

  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    showMessage('أدخل مبلغاً صحيحاً أكبر من صفر.');
    return;
  }

  if (parsedAmount > 999999) {
    showMessage('المبلغ أكبر من الحد المسموح (999,999).');
    return;
  }

  const dateValue = String(formData.get('date') || '').trim();

  if (dateValue && dateValue > todayIso()) {
    showMessage('مينفعش تسجّل مصروف بتاريخ في المستقبل.');
    return;
  }

  busy = true;
  message = '';
  render();

  try {
    const response = await fetch(`/api/expenses/${encodeURIComponent(String(editingId))}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        category: String(formData.get('category') || '').trim(),
        amount: parsedAmount,
        note: String(formData.get('note') || '').trim(),
        payment_method: String(formData.get('payment_method') || 'cash'),
        date: dateValue || todayIso()
      })
    });

    const body = await readJson(response);

    if (!response.ok) {
      throw new Error(errorText(body?.error, response.status));
    }

    editingId = null;
    editDraft = null;
    busy = false;
    message = 'تم تعديل المصروف.';
    messageType = 'success';

    await loadExpenses();
  } catch (error) {
    busy = false;
    showMessage(`تعذر تعديل المصروف: ${error.message}`);
  }
}

async function removeExpense(id) {
  if (busy || id == null) return;

  busy = true;
  message = '';
  render();

  try {
    const response = await fetch(`/api/expenses/${encodeURIComponent(String(id))}`, {
      method: 'DELETE',
      headers: { Accept: 'application/json' }
    });

    const body = await readJson(response);

    if (!response.ok) {
      throw new Error(errorText(body?.error, response.status));
    }

    pendingDeleteId = null;
    busy = false;
    message = 'تم حذف المصروف.';
    messageType = 'success';

    await loadExpenses();
  } catch (error) {
    busy = false;
    showMessage(`تعذر حذف المصروف: ${error.message}`);
  }
}

async function categoryAction(method, url, body) {
  categoryBusy = true;
  render();

  try {
    const response = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: body ? JSON.stringify(body) : undefined
    });

    const data = await readJson(response);

    if (!response.ok) {
      throw new Error(errorText(data?.error, response.status));
    }

    await loadCategories();
    categoryBusy = false;
    message = 'تم تحديث أنواع المصروفات.';
    messageType = 'success';
    render();
  } catch (error) {
    categoryBusy = false;
    showMessage(`تعذر تحديث الأنواع: ${error.message}`);
  }
}

function showMessage(text) {
  message = text;
  messageType = 'error';
  busy = false;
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
    removeExpense(button.dataset.id);
    return;
  }

  if (action === 'edit') {
    editingId = button.dataset.id;
    editDraft = null;
    pendingDeleteId = null;
    render();
    return;
  }

  if (action === 'cancel-edit') {
    editingId = null;
    editDraft = null;
    render();
    return;
  }

  if (action === 'range-today') {
    rangeFrom = todayIso();
    rangeTo = todayIso();
    loadExpenses();
    return;
  }

  if (action === 'retry') {
    loadExpenses();
    return;
  }

  if (action === 'categories-open') {
    categoriesOpen = true;
    render();
    return;
  }

  if (action === 'categories-close') {
    categoriesOpen = false;
    render();
    return;
  }

  if (action === 'category-toggle') {
    categoryAction('PUT', `/api/expense-categories/${encodeURIComponent(button.dataset.id)}`, {
      active: button.dataset.active === '1'
    });
    return;
  }

  if (action === 'category-rename') {
    const current = categories.find(item => String(item.id) === String(button.dataset.id));
    const next = window.prompt('اسم النوع الجديد', current?.name || '');

    if (next == null) return;

    const trimmed = next.trim();

    if (!trimmed) {
      showMessage('اكتب اسم النوع.');
      return;
    }

    categoryAction('PUT', `/api/expense-categories/${encodeURIComponent(button.dataset.id)}`, {
      name: trimmed
    });
    return;
  }

  if (action === 'category-delete') {
    categoryAction('DELETE', `/api/expense-categories/${encodeURIComponent(button.dataset.id)}`);
  }
}

/* زر الإضافة بيتفعّل/يتقفل مع الكتابة، والسبب مكتوب تحت الفورم */
function refreshAddButton() {
  if (!root) return;

  const button = root.querySelector('.expenses-add-button');
  const hint = root.querySelector('[data-role="add-hint"]');

  const reason = !selectedCategory
    ? 'اختر نوع المصروف الأول.'
    : (!amount || parseNum(amount) <= 0 ? 'اكتب مبلغ أكبر من صفر.' : '');

  if (button) button.disabled = busy || !!reason;
  if (hint) hint.textContent = reason;
}

function handleInput(event) {
  const target = event.target;

  if (target.name === 'amount') {
    amount = target.value;
    refreshAddButton();
  }

  if (target.name === 'note') {
    note = target.value;
  }

  if (target.name === 'date') {
    expenseDate = target.value;
  }

  if (target.name === 'name' && target.closest('[data-role="category-add-form"]')) {
    categoryDraft = target.value;
  }

  if (target.dataset.role === 'range-from' || target.dataset.role === 'range-to') {
    const isFrom = target.dataset.role === 'range-from';

    if (isFrom) {
      rangeFrom = target.value;
    } else {
      rangeTo = target.value;
    }

    loadExpenses();
  }
}

function handleSubmit(event) {
  const form = event.target.closest('form');
  if (!form) return;

  if (form.matches('[data-role="expense-form"]')) {
    submitExpense(event);
    return;
  }

  if (form.matches('[data-role="expense-edit-form"]')) {
    submitEdit(event);
    return;
  }

  if (form.matches('[data-role="category-add-form"]')) {
    event.preventDefault();

    const name = String(new FormData(form).get('name') || '').trim();

    if (!name) {
      showMessage('اكتب اسم النوع.');
      return;
    }

    categoryDraft = '';
    categoryAction('POST', '/api/expense-categories', { name });
  }
}

export function mount(container, initialState) {
  unmount();

  root = container;
  state = initialState || {};

  const today = todayIso();

  rangeFrom = today;
  rangeTo = today;
  expenseDate = today;

  selectedCategory = '';
  amount = '';
  note = '';
  paymentMethod = 'cash';
  editingId = null;
  editDraft = null;
  categoriesOpen = false;
  categoryDraft = '';
  pendingDeleteId = null;
  busy = false;
  categoryBusy = false;
  message = '';
  messageType = 'error';

  root.addEventListener('click', handleClick);
  root.addEventListener('input', handleInput);
  root.addEventListener('change', handleInput);
  root.addEventListener('submit', handleSubmit);

  render();

  (async () => {
    if (!state?.settings) {
      try {
        const response = await fetch('/api/state', { headers: { Accept: 'application/json' } });

        if (response.ok) {
          state = await response.json();
        }
      } catch {
        /* بنكمل بالبيانات اللي عندنا */
      }
    }

    if (!root) return;

    await loadCategories();

    if (!root) return;

    await loadExpenses();
  })();
}

export function unmount() {
  if (root) {
    root.removeEventListener('click', handleClick);
    root.removeEventListener('input', handleInput);
    root.removeEventListener('change', handleInput);
    root.removeEventListener('submit', handleSubmit);
    root.innerHTML = '';
  }

  root = null;
  state = null;
  items = [];
  categories = [];
  listTotal = 0;
  listLoading = false;
  listError = '';
  editingId = null;
  editDraft = null;
  categoriesOpen = false;
  categoryDraft = '';
  pendingDeleteId = null;
  busy = false;
  categoryBusy = false;
  message = '';
}
