// public/pages/settings.js

import { parseNum } from '/js/number-input.js';
import { applyTheme, getTheme, THEMES } from '../js/theme.js';
import { isManager } from '../js/role.js';
import { digits } from '../js/money.js';

'use strict';

const TAB_STORAGE_KEY = 'misk-settings-tab';

const TABS = [
  { id: 'identity', label: 'هوية المحل', manager: true },
  { id: 'receipt', label: 'الطباعة والإيصال', manager: true },
  { id: 'appearance', label: 'المظهر', manager: true },
  { id: 'security', label: 'الأمان والنسخ', manager: true }
];

let activeContainer = null;
let currentState = null;
let originalSettings = null;
let draftSettings = null;

let clickHandler = null;
let inputHandler = null;
let submitHandler = null;
let keydownHandler = null;
let themeChangeHandler = null;

let loading = false;
let loadError = '';
let dirty = false;
let currentTab = 'identity';
let managerMode = false;

let users = [];
let usersLoaded = false;
let usersLoading = false;
let usersError = '';
let usersFeedback = '';
let usersFeedbackError = false;
let usersBusy = false;
let usersRequestId = 0;
let passwordUserId = null;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

function hasState(state) {
  return Boolean(
    state &&
    typeof state === 'object' &&
    !Array.isArray(state) &&
    Object.keys(state).length > 0
  );
}

function getProductCount(state) {
  return Array.isArray(state?.products) ? state.products.length : 0;
}

function arabicNumber(value) {
  // one digit system in the program: Latin everywhere, Arabic-Indic nowhere
  return digits(String(value ?? ''));
}

function getManagerTabs() {
  return TABS.filter(tab => managerMode || !tab.manager);
}

function normalizeTab(tabId) {
  const availableTabs = getManagerTabs();

  if (availableTabs.some(tab => tab.id === tabId)) {
    return tabId;
  }

  return availableTabs[0]?.id ?? null;
}

function renderManagerOnlyNotice() {
  return `
    <div class="settings-empty">
      <div class="settings-empty-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="11" width="18" height="10" rx="2"/>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
          <circle cx="12" cy="16" r="1"/>
        </svg>
      </div>
      <p>الإعدادات دي خاصة بالمدير.</p>
    </div>
  `;
}

function readSavedTab() {
  try {
    return localStorage.getItem(TAB_STORAGE_KEY) || 'identity';
  } catch {
    return 'identity';
  }
}

function saveTab(tabId) {
  try {
    localStorage.setItem(TAB_STORAGE_KEY, tabId);
  } catch {
    // Storage may be unavailable.
  }
}

function cloneSettings(settings) {
  return { ...(settings || {}) };
}

function settingsEqual(a, b) {
  const keys = new Set([
    ...Object.keys(a || {}),
    ...Object.keys(b || {})
  ]);

  for (const key of keys) {
    if (String(a?.[key] ?? '') !== String(b?.[key] ?? '')) {
      return false;
    }
  }

  return true;
}

function updateDirtyState() {
  dirty = !settingsEqual(draftSettings, originalSettings);
  updateSaveBar();
}

function updateSaveBar() {
  const bar = activeContainer?.querySelector('[data-role="save-bar"]');
  if (!bar) return;

  bar.classList.toggle('is-visible', dirty);
  bar.setAttribute('aria-hidden', dirty ? 'false' : 'true');
}

function getFieldValue(key) {
  return draftSettings?.[key] ?? '';
}

function renderField({
  key,
  label,
  type = 'text',
  placeholder = '',
  hint = '',
  full = false,
  options = null,
  inputmode = null
}) {
  const value = escapeHtml(getFieldValue(key));
  const fullClass = full ? ' settings-field-full' : '';

  let control = '';

  if (options) {
    control = `
      <select data-setting="${escapeHtml(key)}" id="setting-${escapeHtml(key)}">
        ${options.map(option => `
          <option
            value="${escapeHtml(option.value)}"
            ${String(getFieldValue(key)) === String(option.value) ? 'selected' : ''}
          >${escapeHtml(option.label)}</option>
        `).join('')}
      </select>
    `;
  } else if (type === 'textarea') {
    control = `
      <textarea
        id="setting-${escapeHtml(key)}"
        data-setting="${escapeHtml(key)}"
        placeholder="${escapeHtml(placeholder)}"
        rows="3"
      >${value}</textarea>
    `;
  } else {
    control = `
      <input
        id="setting-${escapeHtml(key)}"
        data-setting="${escapeHtml(key)}"
        type="${type}"
        value="${value}"
        placeholder="${escapeHtml(placeholder)}"
        ${inputmode ? `inputmode="${inputmode}"` : ''}
        autocomplete="off"
      >
    `;
  }

  return `
    <div class="settings-field${fullClass}">
      <label for="setting-${escapeHtml(key)}">${escapeHtml(label)}</label>
      ${control}
      ${hint ? `<span class="settings-field-hint">${escapeHtml(hint)}</span>` : ''}
    </div>
  `;
}

function renderThemes() {
  const selected = getTheme();

  return THEMES.map(theme => `
    <button
      class="settings-theme"
      type="button"
      data-action="theme"
      data-theme="${escapeHtml(theme.id)}"
      aria-pressed="${theme.id === selected ? 'true' : 'false'}"
      aria-label="اختيار مظهر ${escapeHtml(theme.name)}"
    >
      <span class="settings-theme-colors" aria-hidden="true">
        <span
          class="settings-theme-color"
          style="--theme-color:${escapeHtml(theme.color)}"
        ></span>
      </span>
      <span class="settings-theme-name">${escapeHtml(theme.name)}</span>
      <span class="settings-theme-check" aria-hidden="true">✓</span>
    </button>
  `).join('');
}

function renderIdentity() {
  return `
    <section class="settings-card" aria-labelledby="settings-identity-title">
      <div class="settings-card-heading">
        <span class="ico-tile">
          <img src="/icons/box.webp" alt="" width="26" height="26">
        </span>
        <div>
          <h2 id="settings-identity-title">بيانات المحل</h2>
          <p>بيانات الهوية الأساسية للمحل</p>
        </div>
      </div>

      <div class="settings-fields">
        ${renderField({
          key: 'shop_name',
          label: 'اسم المحل',
          placeholder: 'اسم محل العطور'
        })}

        ${renderField({
          key: 'shop_phone',
          label: 'رقم الهاتف',
          placeholder: 'رقم هاتف المحل',
          inputmode: 'tel'
        })}

        ${renderField({
          key: 'shop_address',
          label: 'العنوان',
          placeholder: 'عنوان المحل',
          full: true
        })}

        ${renderField({
          key: 'currency',
          label: 'العملة',
          placeholder: 'جنيه'
        })}

        ${renderField({
          key: 'tax_rate',
          label: 'نسبة الضريبة (%)',
          placeholder: '٠',
          inputmode: 'decimal',
          hint: 'أدخل النسبة المئوية دون علامة %.'
        })}
      </div>
    </section>
  `;
}

function renderReceipt() {
  return `
    <div class="settings-grid">
      <section class="settings-card" aria-labelledby="settings-receipt-title">
        <div class="settings-card-heading">
          <span class="ico-tile">
            <img src="/icons/chart.webp" alt="" width="26" height="26">
          </span>
          <div>
            <h2 id="settings-receipt-title">إعدادات الإيصال</h2>
            <p>تخصيص النصوص ومقاس الطباعة</p>
          </div>
        </div>

        <div class="settings-fields">
          ${renderField({
            key: 'receipt_title',
            label: 'عنوان الإيصال',
            placeholder: 'اسم المحل',
            full: true
          })}

          ${renderField({
            key: 'receipt_footer',
            label: 'تذييل الإيصال',
            type: 'textarea',
            placeholder: 'شكرًا لزيارتكم',
            full: true
          })}

          ${renderField({
            key: 'paper_size',
            label: 'مقاس الورق',
            options: [
              { value: 'A4', label: 'A4' },
              { value: '80mm', label: 'حراري 80mm' }
            ],
            full: true
          })}
        </div>
      </section>

      <section class="settings-card" aria-labelledby="settings-preview-title">
        <div class="settings-card-heading">
          <span class="ico-tile">
            <img src="/icons/floppy.webp" alt="" width="26" height="26">
          </span>
          <div>
            <h2 id="settings-preview-title">معاينة الإيصال</h2>
            <p>معاينة تقريبية للنصوص المحددة</p>
          </div>
        </div>

        <div class="settings-receipt-preview">
          <div class="settings-receipt-paper" data-role="receipt-preview">
            ${renderReceiptPaper()}
          </div>
        </div>
      </section>
    </div>
  `;
}

function renderReceiptPaper() {
  const title = getFieldValue('receipt_title') ||
    getFieldValue('shop_name') ||
    'اسم المحل';

  const footer = getFieldValue('receipt_footer') || 'شكرًا لزيارتكم';

  return `
    <h3>${escapeHtml(title)}</h3>
    <div class="settings-receipt-divider"></div>
    <p>إيصال بيع</p>
    <p>الصنف: ....................</p>
    <p>الكمية: ....................</p>
    <p>الإجمالي: ....................</p>
    <div class="settings-receipt-divider"></div>
    <p>${escapeHtml(footer)}</p>
  `;
}

function renderAppearance() {
  return `
    <section class="settings-card settings-card-full" aria-labelledby="settings-themes-title">
      <div class="settings-card-heading">
        <span class="ico-tile">
          <img src="/icons/gear.webp" alt="" width="26" height="26">
        </span>
        <div>
          <h2 id="settings-themes-title">مظهر التطبيق</h2>
          <p>اختار الثيم المناسب لك. التغيير يطبق فورًا.</p>
        </div>
      </div>

      <div class="settings-themes-list">
        ${renderThemes()}
      </div>
    </section>
  `;
}

function getUserErrorMessage(code, status) {
  const messages = {
    username_taken: 'اسم المستخدم ده مستخدم بالفعل. اختار اسم تاني.',
    invalid_username: 'اسم المستخدم غير صالح. راجع الاسم وحاول تاني.',
    invalid_password: 'كلمة السر لازم تكون ٨ أحرف على الأقل.',
    invalid_role: 'نوع المستخدم غير صالح.',
    invalid_credentials: 'كلمة السر الحالية غير صحيحة.',
    last_manager: 'مينفعش تعطيل آخر مدير في المحل.',
    self_deactivate: 'مينفعش تعطّل حسابك الحالي.'
  };

  if (messages[code]) return messages[code];

  if (status === 401) return 'بيانات تسجيل الدخول غير صحيحة.';
  if (status === 403) return 'مش مسموح لك بتنفيذ العملية دي.';
  if (status === 404) return 'المستخدم المطلوب مش موجود.';
  if (status === 409) return 'مينفعش تنفيذ العملية بسبب تعارض في بيانات المستخدمين.';

  return 'حصل خطأ أثناء تنفيذ العملية. حاول تاني.';
}

function isUserActive(user) {
  return Number(user?.active) === 1;
}

function renderUserPasswordForm(user) {
  if (String(passwordUserId) !== String(user.id)) {
    return '';
  }

  return `
    <form
      class="settings-fields"
      data-user-password-form
      data-user-id="${escapeHtml(user.id)}"
    >
      <div class="settings-field settings-field-full">
        <label for="user-new-password-${escapeHtml(user.id)}">
          كلمة السر الجديدة
        </label>
        <input
          id="user-new-password-${escapeHtml(user.id)}"
          name="new_password"
          type="password"
          minlength="8"
          autocomplete="new-password"
          placeholder="٨ أحرف على الأقل"
          required
          ${usersBusy ? 'disabled' : ''}
        >
        <span class="settings-field-hint">
          كلمة السر لا تظهر بعد الحفظ.
        </span>
      </div>

      <div class="settings-card-actions">
        <button
          class="settings-primary-button"
          type="submit"
          ${usersBusy ? 'disabled' : ''}
        >حفظ كلمة السر</button>

        <button
          class="settings-secondary-button"
          type="button"
          data-action="user-password-cancel"
          ${usersBusy ? 'disabled' : ''}
        >إلغاء</button>
      </div>
    </form>
  `;
}

function renderUsersList() {
  if (usersLoading) {
    return `
      <div class="settings-empty" role="status">
        جاري تحميل المستخدمين...
      </div>
    `;
  }

  if (usersError) {
    return `
      <div class="settings-empty" role="alert">
        <p>${escapeHtml(usersError)}</p>
        <button
          class="settings-secondary-button"
          type="button"
          data-action="users-retry"
          ${usersBusy ? 'disabled' : ''}
        >إعادة المحاولة</button>
      </div>
    `;
  }

  if (!users.length) {
    return `
      <div class="settings-empty">
        مفيش مستخدمين مسجلين.
      </div>
    `;
  }

  return `
    <div class="settings-fields">
      ${users.map(user => {
        const active = isUserActive(user);

        return `
          <div class="settings-field settings-field-full">
            <strong>${escapeHtml(user.username)}</strong>

            <span class="settings-field-hint">
              ${user.role === 'manager' ? 'مدير' : 'كاشير'}
              ${!active ? '<span class="badge">غير نشط</span>' : ''}
            </span>

            <div class="settings-card-actions">
              <button
                class="settings-secondary-button"
                type="button"
                data-action="user-password"
                data-user-id="${escapeHtml(user.id)}"
                ${usersBusy ? 'disabled' : ''}
              >تغيير كلمة السر</button>

              <button
                class="settings-secondary-button"
                type="button"
                data-action="user-active"
                data-user-id="${escapeHtml(user.id)}"
                data-active="${active ? 'false' : 'true'}"
                ${usersBusy ? 'disabled' : ''}
              >${active ? 'تعطيل' : 'تفعيل'}</button>
            </div>

            ${renderUserPasswordForm(user)}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderUsersCard() {
  return `
    <section class="settings-card settings-card-full" aria-labelledby="settings-users-title">
      <div class="settings-card-heading">
        <span class="ico-tile">
          <img src="/icons/users.webp" alt="" width="26" height="26">
        </span>
        <div>
          <h2 id="settings-users-title">المستخدمون</h2>
          <p>كل شخص له حساب دخول خاص بيه، والمدير يضيف الكاشير من هنا.</p>
        </div>
      </div>

      <div data-role="users-list">
        ${renderUsersList()}
      </div>

      <p
        class="settings-feedback${usersFeedbackError ? ' settings-error' : ''}"
        data-role="users-feedback"
        aria-live="polite"
      >${escapeHtml(usersFeedback)}</p>

      <form id="settings-add-user-form">
        <div class="settings-fields">
          <div class="settings-field settings-field-full">
            <strong>إضافة مستخدم</strong>
          </div>

          <div class="settings-field">
            <label for="new-user-username">اسم المستخدم</label>
            <input
              id="new-user-username"
              name="username"
              type="text"
              autocomplete="off"
              placeholder="اسم المستخدم"
              required
              ${usersBusy ? 'disabled' : ''}
            >
          </div>

          <div class="settings-field">
            <label for="new-user-password">كلمة السر</label>
            <input
              id="new-user-password"
              name="password"
              type="password"
              autocomplete="new-password"
              placeholder="٨ أحرف على الأقل"
              required
              minlength="8"
              ${usersBusy ? 'disabled' : ''}
            >
          </div>

          <div class="settings-field">
            <label for="new-user-role">نوع الحساب</label>
            <select
              id="new-user-role"
              name="role"
              ${usersBusy ? 'disabled' : ''}
            >
              <option value="cashier">كاشير</option>
              <option value="manager">مدير</option>
            </select>
          </div>

          <div class="settings-field settings-field-full">
            <button
              class="settings-primary-button"
              type="submit"
              ${usersBusy ? 'disabled' : ''}
            >إضافة مستخدم</button>
          </div>
        </div>
      </form>
    </section>
  `;
}

function renderBackup() {
  return `
    ${renderUsersCard()}

    <div class="settings-grid">
      <section class="settings-card" aria-labelledby="settings-backup-title">
        <div class="settings-card-heading">
          <span class="ico-tile">
            <img src="/icons/floppy.webp" alt="" width="26" height="26">
          </span>
          <div>
            <h2 id="settings-backup-title">النسخ الاحتياطي</h2>
            <p>احفظ نسخة من بيانات الحالة الحالية على جهازك</p>
          </div>
        </div>

        <div class="settings-backup-action">
          <div>
            <strong>نسخة من بيانات التطبيق</strong>
            <p>سيتم تنزيل ملف JSON على جهازك.</p>
          </div>
          <button
            class="settings-primary-button"
            type="button"
            data-action="backup"
            ${hasState(currentState) ? '' : 'disabled'}
          >
            نسخة الآن
          </button>
        </div>

        <p class="settings-card-note">لا يتم رفع الملف إلى أي خادم.</p>
        <p class="settings-feedback" data-role="backup-feedback" aria-live="polite"></p>
      </section>

      <section class="settings-card" aria-labelledby="settings-about-title">
        <div class="settings-card-heading">
          <span class="ico-tile">
            <img src="/icons/chart.webp" alt="" width="26" height="26">
          </span>
          <div>
            <h2 id="settings-about-title">عن البرنامج</h2>
            <p>معلومات الإصدار والبيانات</p>
          </div>
        </div>

        <div class="settings-info-list">
          <div class="settings-info-row">
            <span>إصدار التطبيق</span>
            <strong><bdi class="num" dir="ltr">1.0</bdi></strong>
          </div>
          <div class="settings-info-row">
            <span>عدد الأصناف</span>
            <strong><bdi class="num" dir="ltr">${arabicNumber(getProductCount(currentState))}</bdi></strong>
          </div>
          <div class="settings-info-row">
            <span>آخر تحديث للبيانات</span>
            <strong><bdi class="num" dir="ltr">${escapeHtml(arabicNumber(currentState?.today?.day || 'غير متاح'))}</bdi></strong>
          </div>
        </div>
      </section>

      <section class="settings-card settings-card-full" aria-labelledby="settings-shift-title">
        <div class="settings-card-heading">
          <span class="ico-tile">
            <img src="/icons/hour.webp" alt="" width="26" height="26">
          </span>
          <div>
            <h2 id="settings-shift-title">الوردية</h2>
            <p>حالة الوردية الحالية</p>
          </div>
        </div>

        <div class="settings-unavailable">
          <span class="settings-unavailable-dot" aria-hidden="true"></span>
          <span>الوردية غير متاحة في النسخة الحالية</span>
        </div>
      </section>
    </div>
  `;
}

function renderTabs() {
  const tabs = getManagerTabs();

  return `
    <div class="settings-tabs" role="tablist" aria-label="أقسام الإعدادات">
      ${tabs.map(tab => `
        <button
          class="settings-tab"
          id="settings-tab-${tab.id}"
          type="button"
          role="tab"
          data-tab="${tab.id}"
          aria-controls="settings-panel-${tab.id}"
          aria-selected="${currentTab === tab.id ? 'true' : 'false'}"
          tabindex="${currentTab === tab.id ? '0' : '-1'}"
        >${tab.label}</button>
      `).join('')}
    </div>
  `;
}

function renderPanels() {
  const tabs = getManagerTabs();

  return tabs.map(tab => {
    let content = '';

    if (tab.id === 'identity') content = renderIdentity();
    if (tab.id === 'receipt') content = renderReceipt();
    if (tab.id === 'appearance') content = renderAppearance();
    if (tab.id === 'security') content = renderBackup();

    return `
      <section
        class="settings-panel${currentTab === tab.id ? ' is-active' : ''}"
        id="settings-panel-${tab.id}"
        role="tabpanel"
        aria-labelledby="settings-tab-${tab.id}"
        data-panel="${tab.id}"
        ${currentTab === tab.id ? '' : 'hidden'}
      >
        ${content}
      </section>
    `;
  }).join('');
}

function renderSaveBar() {
  return `
    <div
      class="settings-save-bar"
      data-role="save-bar"
      aria-hidden="true"
    >
      <div class="settings-save-message">
        <span class="settings-save-indicator" aria-hidden="true"></span>
        <span>فيه تعديلات غير محفوظة</span>
      </div>

      <div class="settings-save-actions">
        <button
          class="settings-secondary-button"
          type="button"
          data-action="cancel"
        >إلغاء</button>

        <button
          class="settings-primary-button"
          type="button"
          data-action="save"
        >حفظ</button>
      </div>
    </div>
  `;
}

function render() {
  if (!activeContainer) return;

  if (!getManagerTabs().length) {
    activeContainer.innerHTML = `
      <section class="settings-page" dir="rtl" aria-label="الإعدادات">
        ${renderManagerOnlyNotice()}
      </section>
    `;
    return;
  }

  currentTab = normalizeTab(currentTab) || 'identity';

  activeContainer.innerHTML = `
    <section class="settings-page" dir="rtl" aria-label="الإعدادات">
      ${loadError ? `
        <div class="settings-error" role="alert">${escapeHtml(loadError)}</div>
      ` : ''}

      ${loading ? `
        <div class="settings-loading" role="status">جاري تحميل بيانات التطبيق...</div>
      ` : ''}

      ${renderTabs()}
      ${renderPanels()}
      ${renderSaveBar()}
    </section>
  `;

  updateSaveBar();
}

function switchTab(tabId, focus = false) {
  if (!activeContainer) return;

  const nextTab = normalizeTab(tabId);
  if (!nextTab) return;

  currentTab = nextTab;
  saveTab(nextTab);

  activeContainer.querySelectorAll('[data-tab]').forEach(button => {
    const selected = button.dataset.tab === nextTab;

    button.setAttribute('aria-selected', selected ? 'true' : 'false');
    button.tabIndex = selected ? 0 : -1;

    if (selected && focus) button.focus();
  });

  activeContainer.querySelectorAll('[data-panel]').forEach(panel => {
    const selected = panel.dataset.panel === nextTab;

    panel.classList.toggle('is-active', selected);
    panel.hidden = !selected;
  });

  refreshReceiptPreview();

  if (nextTab === 'security' && managerMode && !usersLoaded && !usersLoading && !usersBusy) {
    loadUsers();
  }
}

function refreshReceiptPreview() {
  const preview = activeContainer?.querySelector('[data-role="receipt-preview"]');
  if (preview) preview.innerHTML = renderReceiptPaper();
}

function downloadBackup() {
  const feedback = activeContainer?.querySelector('[data-role="backup-feedback"]');

  if (!hasState(currentState)) {
    if (feedback) feedback.textContent = 'لا توجد بيانات متاحة لإنشاء نسخة.';
    return;
  }

  let objectUrl = null;

  try {
    const content = JSON.stringify(currentState, null, 2);
    const blob = new Blob([content], {
      type: 'application/json;charset=utf-8'
    });

    objectUrl = URL.createObjectURL(blob);

    const link = document.createElement('a');
    const now = new Date();

    const date = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0')
    ].join('-');

    const time = [
      String(now.getHours()).padStart(2, '0'),
      String(now.getMinutes()).padStart(2, '0'),
      String(now.getSeconds()).padStart(2, '0')
    ].join('-');

    link.href = objectUrl;
    link.download = `misk-backup-${date}-${time}.json`;
    link.style.display = 'none';

    document.body.appendChild(link);
    link.click();
    link.remove();

    if (feedback) feedback.textContent = 'تم تجهيز النسخة للتنزيل.';
  } catch {
    if (feedback) feedback.textContent = 'تعذر إنشاء ملف النسخة الاحتياطية.';
  } finally {
    if (objectUrl) {
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    }
  }
}

function cancelChanges() {
  draftSettings = cloneSettings(originalSettings);
  dirty = false;
  render();
}

async function saveChanges() {
  const saveBar = activeContainer?.querySelector('[data-role="save-bar"]');
  const saveButton = saveBar?.querySelector('[data-action="save"]');
  const message = saveBar?.querySelector('.settings-save-message');

  if (!Array.isArray(currentState?.products)) {
    if (message) {
      message.textContent = 'تعذر حفظ الإعدادات — جرّب تاني';
      message.style.color = 'var(--danger)';
    }
    return;
  }

  if (saveButton?.disabled) return;

  const originalButtonText = saveButton?.textContent;

  if (saveButton) {
    saveButton.disabled = true;
    saveButton.textContent = 'جارٍ الحفظ...';
  }

  if (message) {
    message.textContent = '';
    message.style.color = '';
  }

  const body = {
    settings: draftSettings,
    products: currentState.products
  };

  try {
    const response = await fetch('/api/state', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      credentials: 'same-origin',
      body: JSON.stringify(body)
    });

    if (response.status !== 200) {
      throw new Error('Settings save failed');
    }

    originalSettings = cloneSettings(draftSettings);
    currentState.settings = cloneSettings(draftSettings);
    dirty = false;

    if (message) {
      message.textContent = 'تم حفظ الإعدادات';
      message.style.color = 'var(--success)';
    }

    if (saveButton) {
      saveButton.disabled = true;
    }
  } catch (error) {
    console.error('Misk settings save failed:', error);

    if (message) {
      message.textContent = 'تعذر حفظ الإعدادات — جرّب تاني';
      message.style.color = 'var(--danger)';
    }

    if (saveButton) {
      saveButton.disabled = false;
    }
  } finally {
    if (saveButton) {
      saveButton.textContent = originalButtonText || 'حفظ';
    }
  }
}

function updateDraftField(target) {
  const key = target.dataset.setting;
  if (!key || !draftSettings) return;

  let value = target.value;

  if (key === 'tax_rate') {
    const parsed = parseNum(value);
    value = parsed === null || parsed === undefined ? '' : String(parsed);
  }

  draftSettings[key] = value;

  updateDirtyState();

  if (key === 'receipt_title' || key === 'receipt_footer' || key === 'shop_name') {
    refreshReceiptPreview();
  }
}

function handleKeydown(event) {
  const tab = event.target.closest('[role="tab"][data-tab]');
  if (!tab || !activeContainer?.contains(tab)) return;

  const tabs = Array.from(
    activeContainer.querySelectorAll('[role="tab"][data-tab]')
  );

  const index = tabs.indexOf(tab);
  if (index < 0) return;

  let nextIndex = index;

  if (event.key === 'Home') {
    nextIndex = 0;
  } else if (event.key === 'End') {
    nextIndex = tabs.length - 1;
  } else if (event.key === 'ArrowLeft') {
    nextIndex = (index + 1) % tabs.length;
  } else if (event.key === 'ArrowRight') {
    nextIndex = (index - 1 + tabs.length) % tabs.length;
  } else {
    return;
  }

  event.preventDefault();
  switchTab(tabs[nextIndex].dataset.tab, true);
}

function updateUsersList() {
  const list = activeContainer?.querySelector('[data-role="users-list"]');
  if (list) {
    list.innerHTML = renderUsersList();
  }

  const addForm = activeContainer?.querySelector('#settings-add-user-form');

  addForm?.querySelectorAll('input, select, button').forEach(control => {
    control.disabled = usersBusy;
  });
}

function updateUsersFeedback(message, isError = false) {
  usersFeedback = message;
  usersFeedbackError = isError;

  const feedback = activeContainer?.querySelector('[data-role="users-feedback"]');

  if (feedback) {
    feedback.textContent = message;
    feedback.classList.toggle('settings-error', isError);
  }
}

async function loadUsers() {
  if (!activeContainer || !managerMode || usersLoading || usersBusy) return;
  if (currentTab !== 'security') return;

  const requestId = ++usersRequestId;

  usersLoading = true;
  usersError = '';
  updateUsersList();

  try {
    const response = await fetch('/api/users', {
      method: 'GET',
      headers: {
        Accept: 'application/json'
      },
      credentials: 'same-origin'
    });

    const data = await response.json().catch(() => null);

    if (!response.ok) {
      throw Object.assign(new Error('Users load failed'), {
        code: data?.error,
        status: response.status
      });
    }

    if (!data || !Array.isArray(data.users)) {
      throw new Error('Invalid users response');
    }

    if (requestId !== usersRequestId || !activeContainer) return;

    users = data.users.filter(user =>
      user &&
      user.id !== undefined &&
      user.id !== null &&
      typeof user.username === 'string' &&
      ['manager', 'cashier'].includes(user.role)
    );

    usersLoaded = true;
    usersError = '';
  } catch (error) {
    if (requestId !== usersRequestId || !activeContainer) return;

    usersError = getUserErrorMessage(error.code, error.status);
    usersLoaded = false;
  } finally {
    if (requestId === usersRequestId && activeContainer) {
      usersLoading = false;
      updateUsersList();
    }
  }
}

async function sendUserRequest(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    credentials: 'same-origin',
    body: JSON.stringify(body)
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw Object.assign(new Error('User operation failed'), {
      code: data?.error,
      status: response.status
    });
  }

  return data;
}

async function finishUserAction(message, isError = false) {
  usersBusy = false;
  passwordUserId = null;

  updateUsersFeedback(message, isError);
  updateUsersList();

  usersLoaded = false;

  if (activeContainer && currentTab === 'security') {
    await loadUsers();
  }
}

async function addUser(form) {
  if (usersBusy) return;

  const usernameInput = form.querySelector('[name="username"]');
  const passwordInput = form.querySelector('[name="password"]');
  const roleInput = form.querySelector('[name="role"]');

  const username = usernameInput?.value.trim() || '';
  const password = passwordInput?.value || '';
  const role = roleInput?.value || 'cashier';

  if (!username) {
    updateUsersFeedback('اكتب اسم المستخدم الأول.', true);
    usernameInput?.focus();
    return;
  }

  if (password.length < 8) {
    updateUsersFeedback('كلمة السر لازم تكون ٨ أحرف على الأقل.', true);
    passwordInput?.focus();
    return;
  }

  if (!['manager', 'cashier'].includes(role)) {
    updateUsersFeedback('نوع المستخدم غير صالح.', true);
    roleInput?.focus();
    return;
  }

  usersBusy = true;
  updateUsersFeedback('جاري إضافة المستخدم...');
  updateUsersList();

  const submitButton = form.querySelector('[type="submit"]');

  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = 'جارٍ الإضافة...';
  }

  let success = false;

  try {
    await sendUserRequest('/api/users', {
      username,
      password,
      role
    });

    success = true;
    form.reset();
  } catch (error) {
    updateUsersFeedback(
      getUserErrorMessage(error.code, error.status),
      true
    );
  }

  await finishUserAction(
    success ? 'تمت إضافة المستخدم بنجاح.' : usersFeedback,
    !success
  );
}

function openUserPasswordForm(userId) {
  if (usersBusy) return;

  const user = users.find(item => String(item.id) === String(userId));
  if (!user) return;

  passwordUserId = String(user.id);
  updateUsersList();

  activeContainer
    ?.querySelector(`#user-new-password-${CSS.escape(String(user.id))}`)
    ?.focus();
}

async function changeUserPassword(form) {
  if (usersBusy) return;

  const userId = form.dataset.userId;
  const user = users.find(item => String(item.id) === String(userId));

  if (!user) {
    await finishUserAction('المستخدم المطلوب مش موجود.', true);
    return;
  }

  const passwordInput = form.querySelector('[name="new_password"]');
  const newPassword = passwordInput?.value || '';

  if (newPassword.length < 8) {
    updateUsersFeedback('كلمة السر لازم تكون ٨ أحرف على الأقل.', true);
    passwordInput?.focus();
    return;
  }

  usersBusy = true;
  updateUsersFeedback('جاري تغيير كلمة السر...');
  updateUsersList();

  let success = false;
  let errorMessage = '';

  try {
    await sendUserRequest(
      `/api/users/${encodeURIComponent(userId)}/password`,
      { new_password: newPassword }
    );

    success = true;
  } catch (error) {
    errorMessage = getUserErrorMessage(error.code, error.status);
  }

  await finishUserAction(
    success ? 'تم تغيير كلمة السر بنجاح.' : errorMessage,
    !success
  );
}

async function changeUserActive(userId, active) {
  if (usersBusy) return;

  const user = users.find(item => String(item.id) === String(userId));
  if (!user) return;

  const action = active ? 'تفعيل' : 'تعطيل';

  if (!window.confirm(`متأكد إنك عايز ${action} حساب "${user.username}"؟`)) {
    return;
  }

  usersBusy = true;
  updateUsersFeedback(`جاري ${action} المستخدم...`);
  updateUsersList();

  let success = false;
  let errorMessage = '';

  try {
    await sendUserRequest(
      `/api/users/${encodeURIComponent(userId)}/active`,
      { active }
    );

    success = true;
  } catch (error) {
    errorMessage = getUserErrorMessage(error.code, error.status);
  }

  await finishUserAction(
    success
      ? (active ? 'تم تفعيل المستخدم بنجاح.' : 'تم تعطيل المستخدم بنجاح.')
      : errorMessage,
    !success
  );
}

async function loadState() {
  if (hasState(currentState)) return;

  loading = true;
  loadError = '';
  render();

  try {
    const response = await fetch('/api/state', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin'
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Invalid state response');
    }

    currentState = data;
    originalSettings = cloneSettings(data.settings);
    draftSettings = cloneSettings(data.settings);
    dirty = false;
  } catch {
    loadError = 'تعذر تحميل بيانات التطبيق. حاول إعادة فتح صفحة الإعدادات.';
  } finally {
    loading = false;
    render();

    if (currentTab === 'security' && managerMode && !usersLoaded) {
      loadUsers();
    }
  }
}

export function mount(container, initialState) {
  unmount();

  activeContainer = container;
  managerMode = Boolean(isManager());

  currentState = hasState(initialState) ? initialState : null;

  originalSettings = cloneSettings(currentState?.settings);
  draftSettings = cloneSettings(currentState?.settings);

  loading = false;
  loadError = '';
  dirty = false;

  users = [];
  usersLoaded = false;
  usersLoading = false;
  usersError = '';
  usersFeedback = '';
  usersFeedbackError = false;
  usersBusy = false;
  usersRequestId = 0;
  passwordUserId = null;

  currentTab = normalizeTab(readSavedTab());

  clickHandler = event => {
    const button = event.target.closest('[data-action], [data-tab]');

    if (!button || !activeContainer?.contains(button)) return;

    if (button.dataset.tab) {
      switchTab(button.dataset.tab);
      return;
    }

    const action = button.dataset.action;

    if (action === 'theme') {
      const selected = applyTheme(button.dataset.theme);

      activeContainer.querySelectorAll('[data-action="theme"]').forEach(item => {
        item.setAttribute(
          'aria-pressed',
          item.dataset.theme === selected ? 'true' : 'false'
        );
      });

      return;
    }

    if (action === 'backup') {
      downloadBackup();
      return;
    }

    if (action === 'users-retry') {
      usersLoaded = false;
      loadUsers();
      return;
    }

    if (action === 'user-password') {
      openUserPasswordForm(button.dataset.userId);
      return;
    }

    if (action === 'user-password-cancel') {
      passwordUserId = null;
      updateUsersList();
      return;
    }

    if (action === 'user-active') {
      changeUserActive(
        button.dataset.userId,
        button.dataset.active === 'true'
      );
      return;
    }

    if (action === 'cancel') {
      cancelChanges();
      return;
    }

    if (action === 'save') {
      saveChanges();
    }
  };

  inputHandler = event => {
    const target = event.target;

    if (!target.matches('[data-setting]')) return;
    updateDraftField(target);
  };

  submitHandler = event => {
    const form = event.target;

    if (!activeContainer?.contains(form)) return;

    if (form.id === 'settings-add-user-form') {
      event.preventDefault();
      addUser(form);
      return;
    }

    if (form.matches('[data-user-password-form]')) {
      event.preventDefault();
      changeUserPassword(form);
    }
  };

  keydownHandler = handleKeydown;

  themeChangeHandler = () => {
    if (!activeContainer) return;

    const selected = getTheme();

    activeContainer.querySelectorAll('[data-action="theme"]').forEach(button => {
      button.setAttribute(
        'aria-pressed',
        button.dataset.theme === selected ? 'true' : 'false'
      );
    });
  };

  activeContainer.addEventListener('click', clickHandler);
  activeContainer.addEventListener('input', inputHandler);
  activeContainer.addEventListener('change', inputHandler);
  activeContainer.addEventListener('submit', submitHandler);
  activeContainer.addEventListener('keydown', keydownHandler);

  document.addEventListener('misk:themechange', themeChangeHandler);

  render();

  if (!hasState(currentState)) {
    loadState();
  } else if (currentTab === 'security' && managerMode) {
    loadUsers();
  }
}

export function unmount() {
  usersRequestId++;

  if (activeContainer) {
    if (clickHandler) {
      activeContainer.removeEventListener('click', clickHandler);
    }

    if (inputHandler) {
      activeContainer.removeEventListener('input', inputHandler);
      activeContainer.removeEventListener('change', inputHandler);
    }

    if (submitHandler) {
      activeContainer.removeEventListener('submit', submitHandler);
    }

    if (keydownHandler) {
      activeContainer.removeEventListener('keydown', keydownHandler);
    }

    activeContainer.innerHTML = '';
  }

  if (themeChangeHandler) {
    document.removeEventListener('misk:themechange', themeChangeHandler);
  }

  activeContainer = null;
  currentState = null;
  originalSettings = null;
  draftSettings = null;

  clickHandler = null;
  inputHandler = null;
  submitHandler = null;
  keydownHandler = null;
  themeChangeHandler = null;

  loading = false;
  loadError = '';
  dirty = false;
  currentTab = 'identity';
  managerMode = false;

  users = [];
  usersLoaded = false;
  usersLoading = false;
  usersError = '';
  usersFeedback = '';
  usersFeedbackError = false;
  usersBusy = false;
  passwordUserId = null;
}