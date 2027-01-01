// public/pages/settings.js

import { parseNum } from '/js/number-input.js';
import { applyTheme, getTheme, THEMES } from '../js/theme.js';
import { isManager, roleLabel, getCurrentUser } from '../js/role.js';
import { digits } from '../js/money.js';

'use strict';

const TAB_STORAGE_KEY = 'misk-settings-tab';

const TABS = [
  { id: 'store', label: 'بيانات المنشأة والفاتورة', desc: 'الهوية · الإيصال والطباعة', icon: '🏢', manager: true },
  { id: 'brand', label: 'العلامة التجارية', desc: 'اللوجو · الهوية البصرية', icon: '🏷️', manager: true },
  { id: 'look', label: 'المظهر وتجربة الكاشير', desc: 'الثيم · الإشعارات', icon: '🎨', manager: true },
  { id: 'people', label: 'المستخدمون والصلاحيات', desc: 'الحسابات · الرتب والمنح', icon: '👥', manager: true },
  { id: 'audit', label: 'سجل المراجعة', desc: 'آخر العمليات', icon: '🕓', manager: true },
  { id: 'safety', label: 'الأمان والنسخ', desc: 'كلمة المرور · نسخة احتياطية', icon: '🔒', manager: true }
];

// الـids القديمة المحفوظة في localStorage بتتحول للجديد
const LEGACY_TAB_MAP = {
  identity: 'store',
  receipt: 'store',
  appearance: 'look',
  notifications: 'look',
  roles: 'people',
  security: 'safety'
};

let activeContainer = null;
let currentState = null;
let originalSettings = null;
let draftSettings = null;

let clickHandler = null;
let inputHandler = null;
let submitHandler = null;
let keydownHandler = null;
let themeChangeHandler = null;
let openTabHandler = null;

let loading = false;
let loadError = '';
let dirty = false;
let currentTab = 'store';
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

  const mapped = LEGACY_TAB_MAP[tabId] || tabId;

  if (availableTabs.some(tab => tab.id === mapped)) {
    return mapped;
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
    const saved = localStorage.getItem(TAB_STORAGE_KEY) || 'store';
    return LEGACY_TAB_MAP[saved] || saved;
  } catch {
    return 'store';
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
  } else if (type === 'checkbox') {
    const on = String(getFieldValue(key)) === '1' || getFieldValue(key) === true;

    return `
      <div class="settings-field${fullClass}">
        <label class="settings-check" for="setting-${escapeHtml(key)}">
          <input
            id="setting-${escapeHtml(key)}"
            data-setting="${escapeHtml(key)}"
            type="checkbox"
            ${on ? 'checked' : ''}
          >
          <span>${escapeHtml(label)}</span>
        </label>
        ${hint ? `<span class="settings-field-hint">${escapeHtml(hint)}</span>` : ''}
      </div>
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

function identityPreviewValue(key, fallback) {
  const value = String(getFieldValue(key) || '').trim();
  return escapeHtml(value || fallback);
}

/* معاينة إيصال حقيقية — هيدر المحل + سطر صنف + المجاميع + الفوتر */
function renderIdentityPreview() {
  const shopName = identityPreviewValue('shop_name', 'اسم المحل');
  const shopPhone = identityPreviewValue('shop_phone', 'رقم الهاتف');
  const shopAddress = identityPreviewValue('shop_address', 'العنوان');
  const currency = identityPreviewValue('currency', 'ج.م');
  const tax = String(getFieldValue('tax_rate') || '').trim();

  return `
    <section class="settings-card settings-preview-card" aria-labelledby="settings-preview-title">
      <div class="settings-card-heading">
        <span class="ico-tile">
          <img src="/icons/ledger.webp" alt="" width="26" height="26">
        </span>
        <div>
          <h2 id="settings-preview-title">معاينة الإيصال</h2>
          <p>شكل الإيصال بأرقام تجريبية</p>
        </div>
      </div>

      <div class="settings-preview-receipt" data-identity-preview>
        <strong class="settings-preview-name" data-preview="shop_name">${shopName}</strong>
        <span class="settings-preview-line" data-preview="shop_phone">${shopPhone}</span>
        <span class="settings-preview-line" data-preview="shop_address">${shopAddress}</span>

        <span class="settings-preview-rule" aria-hidden="true"></span>

        <span class="settings-preview-meta">
          <span>إيصال رقم <bdi dir="ltr">0001</bdi></span>
          <span>معاينة</span>
        </span>

        <div class="settings-preview-items">
          <div class="settings-preview-item">
            <span class="settings-preview-item-name">عطر عود ملكي 100 مل</span>
            <span class="settings-preview-item-qty">× <bdi dir="ltr">1</bdi></span>
            <bdi dir="ltr" class="settings-preview-item-amount">750</bdi>
          </div>
          <div class="settings-preview-item">
            <span class="settings-preview-item-name">دهن عود مركز 12 مل</span>
            <span class="settings-preview-item-qty">× <bdi dir="ltr">2</bdi></span>
            <bdi dir="ltr" class="settings-preview-item-amount">300</bdi>
          </div>
        </div>

        <span class="settings-preview-rule" aria-hidden="true"></span>

        <div class="settings-preview-totals">
          <div><span>الإجمالي</span><bdi dir="ltr">1,050 ${currency}</bdi></div>
          <div><span>الخصم</span><bdi dir="ltr">50 ${currency}</bdi></div>
          <div><span>الصافي</span><bdi dir="ltr">1,000 ${currency}</bdi></div>
          <div><span>المدفوع</span><bdi dir="ltr">1,000 ${currency}</bdi></div>
          <div class="settings-preview-tax"><span>الضريبة</span><bdi dir="ltr" data-preview="tax_rate">${tax ? escapeHtml(tax) : '0'}%</bdi></div>
        </div>

        <span class="settings-preview-rule" aria-hidden="true"></span>
        <span class="settings-preview-footer">شكرًا لزيارتكم</span>
      </div>
    </section>
  `;
}

function renderIdentity() {
  return `
    <div class="settings-grid settings-identity-grid">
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
          key: 'tax_enabled',
          label: 'تفعيل الضريبة على الفواتير',
          type: 'checkbox',
          hint: 'لو مقفولة، الضريبة بتتقرأ صفر مهما كانت النسبة.'
        })}

        ${renderField({
          key: 'tax_rate',
          label: 'نسبة الضريبة (%)',
          placeholder: '0',
          inputmode: 'decimal',
          hint: 'من 0 إلى 100، بدون علامة %. مش مسموح تفعيل الضريبة بنسبة صفر.'
        })}
      </div>
    </section>

    ${renderIdentityPreview()}
    </div>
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

      <section class="settings-card" aria-labelledby="settings-receipt-preview-title">
        <div class="settings-card-heading">
          <span class="ico-tile">
            <img src="/icons/floppy.webp" alt="" width="26" height="26">
          </span>
          <div>
            <h2 id="settings-receipt-preview-title">معاينة الإيصال</h2>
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

  /* مصدر واحد: اللي محفوظ في البراندنج الأول، وبعده حقل الإيصال، وبعده الافتراضي */
  const brand = (typeof window !== 'undefined' && window.MiskBranding && window.MiskBranding.brand) || {};
  const footer = String(brand.receipt_footer || '').trim()
    || getFieldValue('receipt_footer')
    || 'شكرًا لزيارتكم';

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
    invalid_password: 'كلمة السر لازم تكون 8 أحرف على الأقل.',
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

function roleLabelText(role) {
  return roleLabel(role) || 'بدون رتبة';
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
      novalidate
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
          placeholder="8 أحرف على الأقل"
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
            <strong><bdi dir="ltr">${escapeHtml(user.username)}</bdi></strong>

            <span class="settings-field-hint">
              ${escapeHtml(roleLabelText(user.role))}
              ${!active ? '<span class="badge">غير نشط</span>' : ''}
            </span>

            <div class="settings-card-actions">
              ${String(getCurrentUser()?.id) === String(user.id)
                ? `<a class="settings-secondary-button" href="/change-password.html">كلمة السر بتاعتك — غيّرها من هنا</a>`
                : `<button
                class="settings-secondary-button"
                type="button"
                data-action="user-password"
                data-user-id="${escapeHtml(user.id)}"
                ${usersBusy ? 'disabled' : ''}
              >تغيير كلمة السر</button>`}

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

      <form id="settings-add-user-form" novalidate>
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
              placeholder="8 أحرف على الأقل"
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
              ${(Array.isArray(roles) && roles.length
                ? roles.map(role => `<option value="${escapeHtml(role.name)}">${escapeHtml(role.name)}</option>`).join('')
                : `<option value="cashier">كاشير</option><option value="manager">مدير</option>`)}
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

function renderRoles() {
  if (rolesLoading && !rolesLoaded) {
    return `
      
        <div class="settings-card">
          <p class="muted">جاري تحميل الرتب...</p>
        </div>
      
    `;
  }

  if (rolesError) {
    return `
      
        <div class="settings-card">
          <p class="settings-error" role="alert">${escapeHtml(rolesError)}</p>
          <button type="button" class="btn btn-secondary" data-action="roles-reload">إعادة المحاولة</button>
        </div>
      
    `;
  }

  const roleList = Array.isArray(roles) ? roles : [];
  const userList = Array.isArray(users) ? users : [];
  const permissionKeys = PERMISSION_KEYS;

  const roleRows = roleList.length
    ? roleList.map(role => {
        const perms = Array.isArray(role.permissions) ? role.permissions : [];
        const allowedSet = new Set(
          perms.filter(p => p && p.allowed).map(p => p.permission)
        );

        const permSwitches = permissionKeys.map(key => {
          const allowed = allowedSet.has(key);
          const label = escapeHtml(PERMISSION_LABELS[key] || key);
          return `
            <button type="button"
              class="chip ${allowed ? 'chip-ok' : 'chip-bad'}"
              data-action="role-perm-toggle"
              data-role-id="${escapeHtml(role.id)}"
              data-permission="${escapeHtml(key)}"
              aria-pressed="${allowed ? 'true' : 'false'}"
              title="${label}">
              ${allowed ? '✓ ' : ''}${label}
            </button>
          `;
        }).join('');

        return `
          <tr data-role-row="${escapeHtml(role.id)}">
            <td>
              <strong>${escapeHtml(role.name)}</strong>
              ${Number(role.is_system) ? '<span class="chip chip-ok">رتبة أساسية</span>' : ''}
            </td>
            <td><bdi dir="ltr">${digits(String(role.users_count || 0))}</bdi></td>
            <td>
              <div class="settings-role-perms">${permSwitches}</div>
            </td>
            <td>
              <div class="row">
                <button type="button" class="btn btn-secondary btn-sm"
                  data-action="role-edit"
                  data-role-id="${escapeHtml(role.id)}">تعديل</button>
                <button type="button" class="btn btn-danger btn-sm"
                  data-action="role-delete"
                  data-role-id="${escapeHtml(role.id)}">حذف</button>
              </div>
            </td>
          </tr>
        `;
      }).join('')
    : `<tr><td colspan="4" class="muted">مفيش رتب مسجلة.</td></tr>`;

  const userRows = userList.length
    ? userList.map(user => {
        const options = roleList.map(role => `
          <option value="${escapeHtml(role.id)}"
            ${Number(user.role_id) === Number(role.id) ? 'selected' : ''}>
            ${escapeHtml(role.name)}
          </option>
        `).join('');

        return `
          <tr>
            <td><bdi dir="ltr">${escapeHtml(user.username || user.name || '')}</bdi></td>
            <td>
              <select class="input"
                data-action="user-role-change"
                data-user-id="${escapeHtml(user.id)}"
                aria-label="رتبة ${escapeHtml(user.username || user.name || '')}">
                ${options}
              </select>
            </td>
          </tr>
        `;
      }).join('')
    : `<tr><td colspan="2" class="muted">مفيش مستخدمين.</td></tr>`;

  const editingRole = rolesEditing && rolesEditing.id
    ? roleList.find(r => Number(r.id) === Number(rolesEditing.id))
    : null;

  const draftPerms = rolesDraftPerms || {};
  const formTitle = editingRole ? `تعديل رتبة: ${escapeHtml(editingRole.name)}` : 'رتبة جديدة';
  const formName = rolesDraftName || '';

  return `
    
      <div class="settings-card">
        <div class="settings-card-heading">
          <h3>الرتب والصلاحيات</h3>
          <button type="button" class="btn btn-primary"
            data-action="role-new">+ رتبة جديدة</button>
        </div>

        <div class="tbl-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>الرتبة</th>
                <th>المستخدمين</th>
                <th>الصلاحيات</th>
                <th>إجراءات</th>
              </tr>
            </thead>
            <tbody>${roleRows}</tbody>
          </table>
        </div>

        <p class="settings-feedback" data-roles-feedback role="status" aria-live="polite"></p>
      </div>

      <div class="settings-card">
        <div class="settings-card-heading">
          <h3>${formTitle}</h3>
          ${editingRole ? '<button type="button" class="btn btn-secondary btn-sm" data-action="role-cancel-edit">إلغاء</button>' : ''}
        </div>

        <form class="settings-fields" data-role-form novalidate>
          <label class="settings-field">
            <span>اسم الرتبة</span>
            <input type="text" class="input" name="role_name"
              value="${escapeHtml(formName)}" maxlength="80" required>
          </label>

          <div class="settings-role-perms">
            ${PERMISSION_KEYS.map(key => {
              const checked = draftPerms[key] === true;
              return `
                <label class="settings-perm-toggle">
                  <input type="checkbox"
                    name="permission"
                    value="${escapeHtml(key)}"
                    ${checked ? 'checked' : ''}>
                  <span>${escapeHtml(PERMISSION_LABELS[key] || key)}</span>
                </label>
              `;
            }).join('')}
          </div>

          <div class="row">
            <button type="submit" class="btn btn-primary">
              ${editingRole ? 'حفظ التعديل' : 'حفظ الرتبة'}
            </button>
          </div>
        </form>

        <p class="settings-feedback" data-roles-form-feedback role="status" aria-live="polite"></p>
      </div>

      <div class="settings-card">
        <div class="settings-card-heading">
          <h3>مين في الرتبة</h3>
        </div>

        <div class="tbl-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>المستخدم</th>
                <th>الرتبة</th>
              </tr>
            </thead>
            <tbody>${userRows}</tbody>
          </table>
        </div>
      </div>
    
  `;
}

const PERMISSION_KEYS = [
  'sales', 'returns', 'line_price', 'line_discount',
  'blends.manage', 'stock', 'stock_cost', 'suppliers',
  'customers', 'expenses', 'reports', 'users', 'settings'
];

const PERMISSION_LABELS = {
  'sales': 'البيع',
  'returns': 'المرتجعات',
  'line_price': 'تعديل سعر السطر',
  'line_discount': 'خصم السطر',
  'blends.manage': 'إدارة التركيبات',
  'stock': 'المخزون',
  'stock_cost': 'تكلفة المخزون',
  'suppliers': 'الموردون',
  'customers': 'العملاء',
  'expenses': 'المصروفات',
  'reports': 'التقارير',
  'users': 'المستخدمون',
  'settings': 'الإعدادات'
};

let roles = [];
let rolesLoaded = false;
let rolesLoading = false;
let rolesError = '';
let rolesBusy = false;
let rolesEditing = null;
let rolesDraftName = '';
let rolesDraftPerms = {};

async function loadRoles() {
  if (rolesLoading || rolesBusy) return;

  rolesLoading = true;
  rolesError = '';
  render();

  try {
    const response = await fetch('/api/roles', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        body?.error === 'forbidden' ? 'الرتب للمدير بس.'
          : `حصل خطأ (${response.status})`
      );
    }

    roles = Array.isArray(body?.roles) ? body.roles : [];
    rolesLoaded = true;
  } catch (error) {
    rolesError = error.message || 'تعذر تحميل الرتب.';
  } finally {
    rolesLoading = false;
    render();
  }
}

function buildPermissionsPayload() {
  const payload = {};
  for (const key of PERMISSION_KEYS) {
    payload[key] = rolesDraftPerms[key] === true;
  }
  return payload;
}

function setRolesFeedback(selector, text, kind) {
  if (!activeContainer) return;
  const box = activeContainer.querySelector(selector);
  if (!box) return;
  box.textContent = text || '';
  box.dataset.kind = kind || '';
}

async function saveRole() {
  if (rolesBusy) return;

  const name = String(rolesDraftName || '').trim();
  if (!name) {
    setRolesFeedback('[data-roles-form-feedback]', 'اكتب اسم الرتبة.', 'error');
    return;
  }

  rolesBusy = true;
  setRolesFeedback('[data-roles-form-feedback]', '');

  try {
    const editingId = rolesEditing && rolesEditing.id ? Number(rolesEditing.id) : null;
    const url = editingId ? `/api/roles/${editingId}` : '/api/roles';
    const method = editingId ? 'PUT' : 'POST';

    const response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        name,
        permissions: buildPermissionsPayload()
      })
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        body?.error === 'forbidden' ? 'التعديل للمدير بس.'
          : body?.error === 'invalid_name' ? 'اسم الرتبة غير صالح.'
            : body?.error === 'system_role' ? 'مش ممكن تعديل رتبة أساسية.'
              : body?.error === 'last_manager' ? 'لازم يفضل مدير واحد على الأقل.'
                : body?.error === 'not_found' ? 'الرتبة مش موجودة.'
                  : `حصل خطأ (${response.status})`
      );
    }

    rolesEditing = null;
    rolesDraftName = '';
    rolesDraftPerms = {};
    await loadRoles();
    setRolesFeedback('[data-roles-feedback]', 'تم حفظ الرتبة.', 'success');
  } catch (error) {
    setRolesFeedback('[data-roles-form-feedback]', error.message, 'error');
  } finally {
    rolesBusy = false;
  }
}

async function deleteRole(roleId) {
  if (rolesBusy) return;

  const id = Number(roleId);
  if (!Number.isInteger(id) || id <= 0) return;

  if (!window.confirm('تحذف الرتبة دي؟')) return;

  rolesBusy = true;
  setRolesFeedback('[data-roles-feedback]', '');

  try {
    const response = await fetch(`/api/roles/${id}`, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        body?.error === 'forbidden' ? 'الحذف للمدير بس.'
          : body?.error === 'last_manager' ? 'مش ممكن حذف آخر مدير.'
            : body?.error === 'system_role' ? 'مش ممكن حذف رتبة أساسية.'
              : body?.error === 'role_in_use' ? 'فيه مستخدمين على الرتبة دي.'
                : body?.error === 'not_found' ? 'الرتبة مش موجودة.'
                  : `حصل خطأ (${response.status})`
      );
    }

    await loadRoles();
    setRolesFeedback('[data-roles-feedback]', 'تم حذف الرتبة.', 'success');
  } catch (error) {
    setRolesFeedback('[data-roles-feedback]', error.message, 'error');
  } finally {
    rolesBusy = false;
  }
}

async function changeUserRole(userId, roleId) {
  if (rolesBusy) return;

  const uid = Number(userId);
  const rid = Number(roleId);
  if (!Number.isInteger(uid) || uid <= 0 || !Number.isInteger(rid) || rid <= 0) return;

  rolesBusy = true;
  setRolesFeedback('[data-roles-feedback]', '');

  try {
    const response = await fetch(`/api/users/${uid}/role`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ role_id: rid })
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        body?.error === 'forbidden' ? 'تغيير الرتبة للمدير بس.'
          : body?.error === 'last_manager' ? 'لازم يفضل مدير واحد على الأقل.'
            : body?.error === 'not_found' ? 'المستخدم أو الرتبة مش موجودين.'
              : `حصل خطأ (${response.status})`
      );
    }

    await loadRoles();
    if (typeof loadUsers === 'function') await loadUsers();
    setRolesFeedback('[data-roles-feedback]', 'تم تغيير الرتبة.', 'success');
  } catch (error) {
    setRolesFeedback('[data-roles-feedback]', error.message, 'error');
  } finally {
    rolesBusy = false;
  }
}

function startEditRole(roleId) {
  const role = (roles || []).find(r => Number(r.id) === Number(roleId));
  if (!role) return;

  rolesEditing = role;
  rolesDraftName = role.name || '';
  rolesDraftPerms = {};
  for (const p of (role.permissions || [])) {
    if (p && p.allowed) rolesDraftPerms[p.permission] = true;
  }
  render();
}

function startNewRole() {
  rolesEditing = null;
  rolesDraftName = '';
  rolesDraftPerms = {};
  render();
}

function cancelEditRole() {
  rolesEditing = null;
  rolesDraftName = '';
  rolesDraftPerms = {};
  render();
}
TABS


let notifSettings = [];
let notifSettingsLoaded = false;
let notifSettingsLoading = false;
let notifSettingsBusy = false;

async function loadNotificationSettings() {
  if (notifSettingsLoading || notifSettingsBusy) return;
  notifSettingsLoading = true;
  render();

  try {
    const response = await fetch('/api/settings/notifications', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`حصل خطأ (${response.status})`);
    notifSettings = Array.isArray(body?.types) ? body.types : [];
    notifSettingsLoaded = true;
  } catch (error) {
    notifSettings = [];
  } finally {
    notifSettingsLoading = false;
    render();
  }
}

async function toggleNotificationSetting(type, enabled) {
  if (notifSettingsBusy) return;
  notifSettingsBusy = true;

  try {
    const response = await fetch('/api/settings/notifications', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ type, enabled })
    });

    const body = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(body?.error === 'forbidden' ? 'التعديل للمدير بس.'
        : body?.error === 'invalid_type' ? 'نوع الإشعار غير معروف.'
          : `حصل خطأ (${response.status})`);
    }

    notifSettings = notifSettings.map(item =>
      item.type === type ? { ...item, enabled } : item
    );
    render();
  } catch (error) {
    // صامت — التبديل هيرجع لحالته لو فشل
  } finally {
    notifSettingsBusy = false;
  }
}

function renderNotificationsSettings() {
  if (notifSettingsLoading && !notifSettingsLoaded) {
    return `
      <div class="settings-card">
        <p class="muted">جاري تحميل إعدادات الإشعارات...</p>
      </div>
    `;
  }

  const live = notifSettings.filter(item => item.live);
  const closed = notifSettings.filter(item => !item.live);

  const renderRow = item => `
    <tr>
      <td>${escapeHtml(item.label)}</td>
      <td class="muted">${escapeHtml(item.when || '')}</td>
      <td>
        <label class="settings-perm-toggle">
          <input type="checkbox"
            data-action="notif-setting-toggle"
            data-type="${escapeHtml(item.type)}"
            ${item.enabled ? 'checked' : ''}>
          <span>${item.enabled ? 'مفتوح' : 'مقفول'}</span>
        </label>
      </td>
    </tr>
  `;

  return `
    <div class="settings-card">
      <div class="settings-card-heading">
        <h3>الإشعارات</h3>
      </div>

      <div class="tbl-wrap">
        <table class="tbl">
          <thead>
            <tr>
              <th>الإشعار</th>
              <th>بيظهر امتى</th>
              <th>مفتوح/مقفول</th>
            </tr>
          </thead>
          <tbody>
            ${live.map(renderRow).join('')}
          </tbody>
        </table>
      </div>

      ${closed.length ? `
        <div class="settings-section-sep">متاح لو حبيت</div>
        <div class="tbl-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>الإشعار</th>
                <th>بيظهر امتى</th>
                <th>مفتوح/مقفول</th>
              </tr>
            </thead>
            <tbody>${closed.map(renderRow).join('')}</tbody>
          </table>
        </div>
      ` : ''}
    </div>
  `;
}


/* ============================================================
   منطقة الخطر (مسح البيانات) — متعطّلة بقرار صاحب المحل (٣١ ديسمبر).
   مش هتنزل على مسك 2 ولا الإنتاج. مفيش endpoint ليها في السيرفر.
   لو اتحتاجت بعدين: مدير بس + كتابة كلمة التأكيد + نسخة احتياطية تلقائية قبلها.
   ============================================================ */

function renderAuditLog() {
  return `
    <section class="settings-card settings-audit-card" aria-labelledby="settings-audit-title">
      <div class="settings-card-heading">
        <span class="ico-tile">
          <img src="/icons/hour.webp" alt="" width="26" height="26">
        </span>
        <div>
          <h2 id="settings-audit-title">سجل المراجعة</h2>
          <p>آخر ٢٠ حركة على البرنامج</p>
        </div>
      </div>

      <div class="settings-audit-actions">
        <button class="settings-secondary-button" type="button" data-action="audit-refresh">
          تحديث
        </button>
        <span class="settings-feedback" data-role="audit-feedback" aria-live="polite"></span>
      </div>

      <div class="settings-audit-table" data-audit-body>
        <p class="settings-card-note">لسه ما اتحمّلش.</p>
      </div>
    </section>
  `;
}

function renderBackup() {
  return `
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

        <div class="settings-restore">
          <strong class="settings-restore-title">استرجاع من ملف</strong>

          <div class="settings-restore-warning" role="note">
            <strong>الاسترجاع بيستبدل كل حاجة</strong>
            <p>الفواتير، العملاء، الدفعات، المشتريات، المصروفات، المخزون، الورديات، والإعدادات — كل ده بيبقى نسخة من الملف اللي هترجعه. أي شغل اتعمل بعد النسخة دي بيضيع.</p>
          </div>

          <p class="settings-card-note">اختار ملف النسخة، واكتب كلمة <b>استرجاع</b> في خانة التأكيد. البرنامج بياخد نسخة أمان كاملة من كل اللي موجود دلوقتي قبل ما يكتب أي حاجة، والنسخة دي بتفضل في القائمة اللي تحت.</p>

          <div class="settings-restore-row">
            <label class="settings-file-pick">
              <input type="file" accept="application/json,.json" data-role="restore-file" aria-label="ملف النسخة">
              <span class="settings-file-pick-button" aria-hidden="true">اختار ملف النسخة</span>
              <span class="settings-file-pick-name" data-role="restore-file-name">مفيش ملف مختار</span>
            </label>

            <label class="settings-confirm-field">
              <span class="settings-confirm-label">كلمة التأكيد</span>
              <input type="text" data-role="restore-confirm" placeholder="اكتب استرجاع" aria-label="كلمة التأكيد" autocomplete="off">
            </label>

            <button class="settings-danger-button" type="button" data-action="restore" disabled>
              استرجاع من الملف
            </button>
          </div>

          <p class="settings-feedback" data-role="restore-feedback" aria-live="polite"></p>
        </div>

        <div class="settings-safety">
          <div class="settings-safety-head">
            <strong class="settings-restore-title">نسخ الأمان (آخر ٥)</strong>
            <button class="settings-secondary-button" type="button" data-action="snapshot-refresh">
              تحديث
            </button>
          </div>
          <p class="settings-card-note">بتتحفظ لوحدها قبل كل استرجاع، وفيها كل بيانات المحل وقتها. لو استرجاع طلع غلط، ارجع من النسخة اللي قبله.</p>
          <div class="settings-safety-list" data-safety-list>
            <p class="settings-card-note">جارٍ التحميل...</p>
          </div>
          <p class="settings-feedback" data-role="safety-feedback" aria-live="polite"></p>
        </div>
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

        <div class="settings-shift-state" data-settings-shift>
          <span class="settings-shift-dot" aria-hidden="true"></span>
          <span data-shift-text>جارٍ تحميل حالة الوردية...</span>
        </div>
      </section>
    </div>
  `;
}

const BRAND_ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const BRAND_TYPE_MESSAGE = 'اللوجو لازم يكون PNG أو JPG أو WebP — ملفات SVG مش مدعومة.';
const BRAND_MAX_BYTES = 1024 * 1024;
const BRAND_DEFAULT_LOGO = '/brand/misk-word-cream.png';
const BRAND_DEFAULTS = {
  shop_name: 'مسك للعطور',
  shop_tagline: '',
  primary_color: '',
  phone: '',
  address: '',
  commercial_register: '',
  tax_number: '',
  receipt_footer: ''
};

let brandDraft = null;

function brandCurrentLogo() {
  const branding = window.MiskBranding;

  if (branding && branding.custom && branding.url) {
    return branding.url;
  }

  return BRAND_DEFAULT_LOGO;
}

function setBrandStatus(message, isError) {
  const node = activeContainer?.querySelector('[data-brand-status]');
  if (!node) return;

  node.textContent = message || '';
  node.classList.toggle('is-error', Boolean(isError));
}

function brandFileProblem(file) {
  if (!file) return 'اختار ملف صورة الأول.';

  const type = String(file.type || '').toLowerCase();

  if (!BRAND_ALLOWED_TYPES.includes(type)) {
    return BRAND_TYPE_MESSAGE;
  }

  if (!file.size) return 'الملف فاضي.';

  if (file.size > BRAND_MAX_BYTES) {
    return 'حجم اللوجو أكبر من ١ ميجا. اختار صورة أصغر.';
  }

  return '';
}

/* متوسط سطوع اللوجو — عشان المعاينة تختار خلفية يبان عليها اللوجو */
function brandLogoTone(image) {
  try {
    const size = 32;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;

    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, size, size);

    const pixels = context.getImageData(0, 0, size, size).data;
    let total = 0;
    let weight = 0;

    for (let index = 0; index < pixels.length; index += 4) {
      const alpha = pixels[index + 3] / 255;
      if (alpha < 0.15) continue;

      const luma = (0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2]) / 255;
      total += luma * alpha;
      weight += alpha;
    }

    if (!weight) return 'light';
    return (total / weight) > 0.6 ? 'light' : 'dark';
  } catch {
    return 'light';
  }
}

/* المعاينة بتاخد اللون الغامق/الفاتح من اللوجو نفسه */
function applyPreviewTone(image) {
  const box = activeContainer?.querySelector('[data-brand-preview]');
  if (!box || !image || !image.naturalWidth) return;
  box.dataset.logoTone = brandLogoTone(image);
}

function setPreviewLogo(url) {
  const image = activeContainer?.querySelector('[data-brand-preview-img]');
  if (!image) return;

  if (image.getAttribute('src') === url && image.naturalWidth) {
    applyPreviewTone(image);
    return;
  }

  image.addEventListener('load', () => applyPreviewTone(image), { once: true });
  if (image.getAttribute('src') !== url) image.src = url;
}

function refreshBrandPreview() {
  const image = activeContainer?.querySelector('[data-brand-preview-img]');
  const reset = activeContainer?.querySelector('[data-action="brand-reset"]');
  const branding = window.MiskBranding;
  const custom = Boolean(branding && branding.custom);

  if (image) setPreviewLogo(brandCurrentLogo());
  if (reset) reset.disabled = !custom;
}

async function uploadBrandLogo(file) {
  const problem = brandFileProblem(file);

  if (problem) {
    setBrandStatus(problem, true);
    return;
  }

  setBrandStatus('جاري رفع اللوجو...', false);

  try {
    const response = await fetch('/api/branding/logo', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': file.type, Accept: 'application/json' },
      body: file
    });

    const body = await response.json().catch(() => null);

    if (!response.ok || !body || body.ok !== true) {
      setBrandStatus((body && body.error) || 'تعذّر رفع اللوجو.', true);
      return;
    }

    if (window.MiskBranding && typeof window.MiskBranding.refresh === 'function') {
      window.MiskBranding.refresh();
    }

    if (body.rev) setPreviewLogo('/api/branding/logo?v=' + encodeURIComponent(body.rev));

    const reset = activeContainer?.querySelector('[data-action="brand-reset"]');
    if (reset) reset.disabled = false;

    setBrandStatus('اتحفظ. اللوجو بقى في كل الشاشات والإيصال.', false);
  } catch {
    setBrandStatus('تعذّر الاتصال بالسيرفر.', true);
  }
}

async function resetBrandLogo() {
  setBrandStatus('جاري الرجوع للوجو الأصلي...', false);

  try {
    const response = await fetch('/api/branding/logo', {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });

    const body = await response.json().catch(() => null);

    if (!response.ok || !body || body.ok !== true) {
      setBrandStatus((body && body.error) || 'تعذّر الرجوع للوجو الأصلي.', true);
      return;
    }

    if (window.MiskBranding && typeof window.MiskBranding.refresh === 'function') {
      /* بنستنى الريفريش يخلص، وإلا المعاينة بتقرا الحالة القديمة
         وتفضل على رابط اللوجو المرفوع (اللي بقى 404) */
      await window.MiskBranding.refresh();
    }

    refreshBrandPreview();

    setPreviewLogo(BRAND_DEFAULT_LOGO);

    setBrandStatus('رجع اللوجو الأصلي.', false);
  } catch {
    setBrandStatus('تعذّر الاتصال بالسيرفر.', true);
  }
}

function renderBranding() {
  const custom = Boolean(window.MiskBranding && window.MiskBranding.custom);

  return `
    <section class="settings-card settings-card-full" aria-labelledby="settings-brand-title">
      <div class="settings-card-heading">
        <span class="ico-tile" aria-hidden="true">🏷️</span>
        <div>
          <h2 id="settings-brand-title">العلامة التجارية</h2>
          <p>لوجو المحل — بيتغيّر في شاشة الدخول واللودينج وهيدر البرنامج والتاب والإيصال المطبوع.</p>
        </div>
      </div>

      <div class="settings-brand">
        <div class="settings-brand-preview" data-brand-preview>
          <img src="${escapeHtml(brandCurrentLogo())}" alt="لوجو المحل الحالي" data-brand-preview-img>
        </div>

        <div class="settings-brand-side">
          <div class="settings-brand-actions">
            <label class="settings-primary-button settings-brand-upload">
              <input type="file" accept="image/png,image/jpeg,image/webp"
                data-action="brand-file" hidden>
              <span>ارفع لوجو جديد</span>
            </label>

            <button type="button" class="settings-secondary-button"
              data-action="brand-reset" ${custom ? '' : 'disabled'}>رجّع اللوجو الأصلي</button>
          </div>

          <p class="settings-brand-hint">PNG أو JPG أو WebP — بحد أقصى ١ ميجا. لو مفيش لوجو مرفوع، البرنامج بيستخدم اللوجو الأصلي.</p>
          <p class="settings-brand-status" data-brand-status role="status"></p>
        </div>
      </div>

      ${renderBrandIdentityFields()}
    </section>
  `;
}

function brandDraftValue(key) {
  const draft = brandDraft || {};
  const brand = (window.MiskBranding && window.MiskBranding.brand) || {};
  const fallback = BRAND_DEFAULTS[key] || '';

  if (draft[key] !== undefined && draft[key] !== null) return String(draft[key]);
  if (brand[key] !== undefined && brand[key] !== null) return String(brand[key]);

  return fallback;
}

function renderBrandField(key, label, placeholder, extra = '') {
  return `
    <label class="settings-brand-field">
      <span>${label}</span>
      <input type="text" data-brand-field="${key}" value="${escapeHtml(brandDraftValue(key))}"
        placeholder="${escapeHtml(placeholder || '')}" ${extra}>
    </label>
  `;
}

function renderBrandIdentityFields() {
  const color = brandDraftValue('primary_color') || '#8A6A2F';

  return `
    <div class="settings-brand-identity">
      <h3 class="settings-brand-subtitle">اسم المحل واللون وبيانات الإيصال</h3>

      <div class="settings-brand-fields">
        ${renderBrandField('shop_name', 'اسم المحل', 'مسك للعطور')}
        ${renderBrandField('shop_tagline', 'سطر تحت الاسم (اختياري)', 'عطور شرقية أصيلة')}

        <label class="settings-brand-field settings-brand-color">
          <span>اللون الأساسي</span>
          <span class="settings-brand-color-row">
            <input type="color" data-brand-color value="${escapeHtml(color)}" aria-label="منتقي اللون">
            <input type="text" data-brand-field="primary_color" value="${escapeHtml(brandDraftValue('primary_color'))}"
              placeholder="#8A6A2F" maxlength="7" dir="ltr">
          </span>
        </label>

        ${renderBrandField('phone', 'هاتف المحل (اختياري)', '01xxxxxxxxx', 'inputmode="tel"')}
        ${renderBrandField('address', 'العنوان (اختياري)', 'المعادي، القاهرة')}
        ${renderBrandField('commercial_register', 'السجل التجاري (اختياري)', '123456')}
        ${renderBrandField('tax_number', 'الرقم الضريبي (اختياري)', '123-456-789')}

        <label class="settings-brand-field settings-brand-field-full">
          <span>فوتر الإيصال (سطرين بالكتير)</span>
          <textarea data-brand-field="receipt_footer" rows="2"
            placeholder="شكرًا لزيارتكم — الاستبدال خلال ١٤ يوم">${escapeHtml(brandDraftValue('receipt_footer'))}</textarea>
        </label>
      </div>

      <div class="settings-brand-actions">
        <button type="button" class="settings-primary-button" data-action="brand-save">حفظ العلامة</button>
        <button type="button" class="settings-secondary-button" data-action="brand-defaults">رجّع الافتراضي</button>
      </div>

      <div class="settings-brand-live" data-brand-live>
        <p class="settings-brand-live-title" data-brand-live-title>${escapeHtml(brandDraftValue('shop_name') || BRAND_DEFAULTS.shop_name)}</p>
        <p class="settings-brand-live-tagline" data-brand-live-tagline>${escapeHtml(brandDraftValue('shop_tagline'))}</p>
        <span class="settings-brand-live-button" data-brand-live-button>زر أساسي — معاينة التباين</span>
        <p class="settings-brand-live-meta" data-brand-live-meta></p>
      </div>
    </div>
  `;
}

function brandContrastText(hex) {
  if (window.MiskBranding && typeof window.MiskBranding.onColor === 'function') {
    return window.MiskBranding.onColor(hex);
  }

  return '#FFFFFF';
}

function updateBrandLive() {
  const live = activeContainer?.querySelector('[data-brand-live]');
  if (!live) return;

  const color = String(brandDraftValue('primary_color') || '').trim();
  const valid = /^#[0-9a-fA-F]{6}$/.test(color);
  const text = valid ? brandContrastText(color) : '#FFFFFF';

  const title = live.querySelector('[data-brand-live-title]');
  const tagline = live.querySelector('[data-brand-live-tagline]');
  const button = live.querySelector('[data-brand-live-button]');
  const meta = live.querySelector('[data-brand-live-meta]');

  if (title) {
    title.textContent = brandDraftValue('shop_name') || BRAND_DEFAULTS.shop_name;
    if (valid) title.style.color = color;
  }

  if (tagline) {
    const value = brandDraftValue('shop_tagline');
    tagline.textContent = value;
    tagline.hidden = !value;
  }

  if (button) {
    button.style.background = valid ? color : 'var(--c1)';
    button.style.color = text;
  }

  if (meta) {
    const parts = [];
    if (brandDraftValue('phone')) parts.push('هاتف');
    if (brandDraftValue('address')) parts.push('عنوان');
    if (brandDraftValue('commercial_register')) parts.push('سجل تجاري');
    if (brandDraftValue('tax_number')) parts.push('رقم ضريبي');
    if (brandDraftValue('receipt_footer')) parts.push('فوتر');
    meta.textContent = parts.length ? 'هيظهر على الإيصال: ' + parts.join(' · ') : 'مفيش بيانات إضافية على الإيصال';
  }

  /* معاينة اللون على زراير الصفحة نفسها قبل الحفظ */
  document.documentElement.style.setProperty('--brand-primary-preview', valid ? color : '');
}

/* الحفظ في تبويب العلامة لازم يحدّث مسودة «بيانات المنشأة» كمان،
   وإلا حفظ التبويب التاني بيرجّع القيم القديمة ويكتب فوق الجديدة */
function applyBrandToSettings(brand) {
  const map = {
    shop_name: String(brand.shop_name || ''),
    shop_phone: String(brand.phone || ''),
    shop_address: String(brand.address || ''),
    receipt_footer: String(brand.receipt_footer || '')
  };

  for (const [key, value] of Object.entries(map)) {
    if (draftSettings) draftSettings[key] = value;
    if (originalSettings) originalSettings[key] = value;
    if (currentState && currentState.settings) currentState.settings[key] = value;

    const input = activeContainer?.querySelector(`[data-setting="${key}"]`);
    if (input && input.type !== 'checkbox') input.value = value;
  }

  document.title = map.shop_name
    ? `${map.shop_name} | إدارة المحل`
    : 'مسك | إدارة المحل';
}

async function saveBrandIdentity() {
  const draft = {};

  activeContainer?.querySelectorAll('[data-brand-field]').forEach(node => {
    draft[node.dataset.brandField] = String(node.value || '').trim();
  });

  const color = String(draft.primary_color || '').trim();

  if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) {
    setBrandStatus('اللون لازم يكون بصيغة #RRGGBB.', true);
    return;
  }

  setBrandStatus('جاري الحفظ...', false);

  try {
    const response = await fetch('/api/branding/theme', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(draft)
    });

    const body = await response.json().catch(() => null);

    if (!response.ok || !body || body.ok !== true) {
      setBrandStatus((body && body.error) || 'تعذّر حفظ العلامة.', true);
      return;
    }

    brandDraft = null;

    if (body.brand) applyBrandToSettings(body.brand);

    if (window.MiskBranding && typeof window.MiskBranding.refresh === 'function') {
      window.MiskBranding.refresh();
    }

    setBrandStatus('اتحفظ. الاسم واللون وبيانات الإيصال اتطبقوا.', false);
  } catch {
    setBrandStatus('تعذّر الاتصال بالسيرفر.', true);
  }
}

async function resetBrandIdentity() {
  const confirmed = window.confirm(
    'ده هيمسح: اسم المحل (يرجع «مسك للعطور») · السطر تحت الاسم · اللون الأساسي · ' +
    'السجل التجاري · الرقم الضريبي · فوتر الإيصال · تليفون المحل وعنوانه.\n\nمتأكد؟'
  );

  if (!confirmed) return;

  setBrandStatus('جاري الرجوع للافتراضي...', false);

  try {
    const response = await fetch('/api/branding/theme', {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });

    const body = await response.json().catch(() => null);

    if (!response.ok || !body || body.ok !== true) {
      setBrandStatus((body && body.error) || 'تعذّر الرجوع للافتراضي.', true);
      return;
    }

    brandDraft = { ...BRAND_DEFAULTS };

    if (body.brand) applyBrandToSettings(body.brand);

    if (window.MiskBranding && typeof window.MiskBranding.refresh === 'function') {
      window.MiskBranding.refresh();
    }

    const panel = activeContainer?.querySelector('#settings-panel-brand');
    if (panel) panel.innerHTML = renderBranding();

    setBrandStatus('رجع الاسم واللون والفوتر لقيم مسك الأصلية.', false);
  } catch {
    setBrandStatus('تعذّر الاتصال بالسيرفر.', true);
  }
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
        >
          <span class="settings-tab-ico" aria-hidden="true">${tab.icon || ''}</span>
          <span class="settings-tab-txt">
            <span class="settings-tab-label">${tab.label}</span>
            ${tab.desc ? `<span class="settings-tab-desc">${tab.desc}</span>` : ''}
          </span>
        </button>
      `).join('')}
    </div>
  `;
}

function renderPanelContent(tabId) {
  if (tabId === 'store') return `${renderIdentity()}${renderReceipt()}`;
  if (tabId === 'brand') {
    queueMicrotask(() => {
      updateBrandLive();
      refreshBrandPreview();
    });
    return renderBranding();
  }
  if (tabId === 'look') return `${renderAppearance()}${renderNotificationsSettings()}`;
  if (tabId === 'people') return `${renderUsersCard()}${renderRoles()}`;
  if (tabId === 'audit') return renderAuditLog();
  if (tabId === 'safety') return renderBackup();
  return '';
}

function renderPanels() {
  const tabs = getManagerTabs();

  return tabs.map(tab => `
      <section
        class="settings-panel${currentTab === tab.id ? ' is-active' : ''}"
        id="settings-panel-${tab.id}"
        role="tabpanel"
        aria-labelledby="settings-tab-${tab.id}"
        data-panel="${tab.id}"
        ${currentTab === tab.id ? '' : 'hidden'}
      >
        ${renderPanelContent(tab.id)}
      </section>
    `).join('');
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

/* معاينة الهوية بتتحدّث مع الكتابة */
function syncIdentityPreview(key, value) {
  const preview = activeContainer?.querySelector('[data-identity-preview]');
  if (!preview) return;

  const target = preview.querySelector(`[data-preview="${key}"]`);
  if (!target) return;

  const text = String(value || '').trim();

  if (key === 'tax_rate') {
    target.textContent = `${text || '0'}%`;
    return;
  }

  target.textContent = text || target.textContent;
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

  currentTab = normalizeTab(currentTab) || 'store';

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

  /* سجل المراجعة */
  if (nextTab === 'audit' && managerMode) {
    loadAuditLog();
  }

  /* حالة الوردية ونسخ الأمان في تبويب الأمان */
  if (nextTab === 'safety' && managerMode) {
    loadSettingsShift();
    loadSafetyCopies();
  }

  /* المستخدمون + الرتب */
  if (nextTab === 'people' && managerMode) {
    if (!usersLoaded && !usersLoading && !usersBusy) {
      loadUsers();
    }
    if (!rolesLoaded && !rolesLoading && !rolesBusy) {
      loadRoles();
    }
  }

  if (nextTab === 'look' && managerMode) {
    if (!notifSettingsLoaded && !notifSettingsLoading && !notifSettingsBusy) {
      loadNotificationSettings();
    }
  }
}

function refreshReceiptPreview() {
  const preview = activeContainer?.querySelector('[data-role="receipt-preview"]');
  if (preview) preview.innerHTML = renderReceiptPaper();
}

/* سجل المراجعة */
const AUDIT_LABELS = {
  'sale.create': 'فاتورة جديدة',
  'return.create': 'مرتجع',
  'customer.payment': 'دفعة عميل',
  'settings.update': 'تعديل إعدادات',
  'user.create': 'مستخدم جديد',
  'user.update': 'تعديل مستخدم',
  'user.password': 'كلمة مرور',
  'backup.restore': 'استرجاع نسخة',
  'backup.export': 'تصدير نسخة',
  'backup.recover': 'رجوع من نسخة أمان',
  'auth.login': 'تسجيل دخول',
  'product.create': 'صنف جديد',
  'product.update': 'تعديل صنف',
  'product.delete': 'حذف صنف',
  'product.activate': 'تشغيل صنف',
  'product.deactivate': 'إيقاف صنف',
  'purchase.create': 'فاتورة شراء',
  'purchase.receive': 'استلام مشتريات',
  'purchase.cancel': 'إلغاء شراء',
  'shift.open': 'فتح وردية',
  'shift.close': 'إقفال وردية',
  'drawer.movement': 'حركة درج',
  'stock.adjust': 'تعديل رصيد'
};

function auditTimeLabel(value) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return '';

  const pad = n => String(n).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/* حالة الوردية في الإعدادات — نفس مصدر الحقيقة بتاع اللوحة والهيدر */
async function loadSettingsShift() {
  const host = activeContainer?.querySelector('[data-settings-shift]');
  if (!host) return;

  const text = host.querySelector('[data-shift-text]');

  try {
    const response = await fetch('/api/shifts/current', {
      headers: { Accept: 'application/json' }
    });

    if (!response.ok) throw new Error(String(response.status));

    const body = await response.json();
    const shift = body?.shift || body || null;
    const open = shift?.status === 'open';

    host.classList.toggle('is-open', open);

    if (text) {
      text.textContent = open
        ? `وردية مفتوحة${shift.opened_at ? ` من ${new Date(shift.opened_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}` : ''}`
        : 'مفيش وردية مفتوحة';
    }
  } catch {
    host.classList.remove('is-open');
    if (text) text.textContent = 'تعذّر تحميل حالة الوردية';
  }
}

async function loadAuditLog() {
  const body = activeContainer?.querySelector('[data-audit-body]');
  const feedback = activeContainer?.querySelector('[data-role="audit-feedback"]');

  if (!body) return;

  if (feedback) feedback.textContent = 'جارٍ التحميل...';

  try {
    const response = await fetch('/api/audit?limit=20', { credentials: 'same-origin' });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      body.innerHTML = `<p class="settings-card-note">${response.status === 403 ? 'السجل للمدير بس.' : 'تعذر تحميل السجل.'}</p>`;
      if (feedback) feedback.textContent = '';
      return;
    }

    const items = Array.isArray(data.items) ? data.items : [];

    if (!items.length) {
      body.innerHTML = '<p class="settings-card-note">مفيش حركات مسجّلة بعد.</p>';
      if (feedback) feedback.textContent = '';
      return;
    }

    body.innerHTML = `
      <table class="settings-audit-table-el">
        <thead>
          <tr><th>الوقت</th><th>المستخدم</th><th>الحركة</th></tr>
        </thead>
        <tbody>
          ${items.map(item => `
            <tr>
              <td><bdi dir="ltr">${escapeHtml(auditTimeLabel(item.at))}</bdi></td>
              <td>${escapeHtml(item.user_name || '—')}</td>
              <td>${escapeHtml(AUDIT_LABELS[item.action] || item.action)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;

    if (feedback) feedback.textContent = '';
  } catch (error) {
    body.innerHTML = '<p class="settings-card-note">تعذر تحميل السجل.</p>';
    if (feedback) feedback.textContent = '';
  }
}

/* نسخ الأمان: اللي بتتحفظ لوحدها قبل كل استرجاع */
function formatBytes(bytes) {
  const value = Number(bytes) || 0;

  if (value >= 1048576) return `${(value / 1048576).toFixed(1)} ميجا`;
  if (value >= 1024) return `${Math.round(value / 1024)} كيلو`;

  return `${value} بايت`;
}

async function loadSafetyCopies() {
  const host = activeContainer?.querySelector('[data-safety-list]');
  const feedback = activeContainer?.querySelector('[data-role="safety-feedback"]');

  if (!host) return;

  try {
    const response = await fetch('/api/backup/snapshots', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      host.innerHTML = `<p class="settings-card-note">${response.status === 403 ? 'نسخ الأمان للمدير بس.' : 'تعذر تحميل نسخ الأمان.'}</p>`;
      return;
    }

    const items = Array.isArray(data.items) ? data.items : [];

    if (!items.length) {
      host.innerHTML = '<p class="settings-card-note">مفيش نسخ أمان بعد — أول نسخة بتتحفظ قبل أول استرجاع.</p>';
      if (feedback) feedback.textContent = '';
      return;
    }

    host.innerHTML = items.map(item => `
      <div class="settings-safety-row" data-snapshot="${escapeHtml(item.id)}">
        <div class="settings-safety-info">
          <strong><bdi dir="ltr">${escapeHtml(auditTimeLabel(item.at))}</bdi></strong>
          <span class="settings-safety-meta">
            ${escapeHtml(item.user_name || '—')} ·
            ${item.kind === 'full'
              ? `${arabicNumber(item.rows)} صف · ${arabicNumber(item.tables)} جدول`
              : 'نسخة قديمة: إعدادات وأصناف بس'}
            · ${formatBytes(item.bytes)}
          </span>
        </div>
        <div class="settings-safety-actions">
          <button class="settings-secondary-button" type="button"
                  data-action="snapshot-recover" data-snapshot-id="${escapeHtml(item.id)}">
            رجوع للنسخة دي
          </button>
          <button class="settings-secondary-button" type="button"
                  data-action="snapshot-download" data-snapshot-id="${escapeHtml(item.id)}">
            تنزيل
          </button>
        </div>
      </div>
    `).join('');

    if (feedback) feedback.textContent = '';
  } catch (error) {
    host.innerHTML = '<p class="settings-card-note">تعذر تحميل نسخ الأمان.</p>';
  }
}

async function recoverFromSnapshot(snapshotId) {
  const confirmInput = activeContainer?.querySelector('[data-role="restore-confirm"]');
  const feedback = activeContainer?.querySelector('[data-role="safety-feedback"]');

  if (!snapshotId) return;

  if (String(confirmInput?.value || '').trim() !== 'استرجاع') {
    if (feedback) feedback.textContent = 'اكتب كلمة استرجاع في خانة الاسترجاع فوق الأول.';
    confirmInput?.focus();
    return;
  }

  if (feedback) feedback.textContent = 'جارٍ الرجوع من نسخة الأمان...';

  try {
    const response = await fetch(`/api/backup/snapshots/${encodeURIComponent(snapshotId)}/restore`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'استرجاع' })
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const messages = {
        confirm_required: 'كلمة التأكيد مش مطابقة.',
        snapshot_corrupt: 'النسخة دي تالفة — جرّب نسخة أقدم.',
        restore_failed: 'الرجوع فشل — القاعدة رجعت لحالتها قبل المحاولة.',
        restore_too_large: 'النسخة دي أكبر من اللي البرنامج بيرجّعها في مرة واحدة. مفيش حاجة اتغيّرت. كلّم الدعم.',
        not_found: 'النسخة مش موجودة.',
        forbidden: 'الرجوع للمدير بس.'
      };

      if (feedback) feedback.textContent = messages[data.error] || 'تعذر الرجوع من النسخة.';
      return;
    }

    if (feedback) {
      feedback.textContent = data.partial
        ? 'النسخة دي قديمة وفيها إعدادات وأصناف بس. جارٍ إعادة التحميل...'
        : `رجعت ${arabicNumber(data.rows || 0)} صف من ${arabicNumber(data.tables || 0)} جدول. جارٍ إعادة التحميل...`;
    }

    window.setTimeout(() => window.location.reload(), 900);
  } catch (error) {
    if (feedback) feedback.textContent = 'تعذر الرجوع من النسخة.';
  }
}

async function downloadSnapshotFile(snapshotId) {
  const feedback = activeContainer?.querySelector('[data-role="safety-feedback"]');

  if (!snapshotId) return;

  if (feedback) feedback.textContent = 'جارٍ تجهيز النسخة...';

  try {
    const response = await fetch(`/api/backup/snapshots/${encodeURIComponent(snapshotId)}`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });

    if (!response.ok) {
      if (feedback) feedback.textContent = 'تعذر تنزيل النسخة.';
      return;
    }

    const data = await response.json();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = `misk-safety-${String(snapshotId).slice(0, 8)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    if (feedback) feedback.textContent = 'النسخة اتنزلت على جهازك.';
  } catch (error) {
    if (feedback) feedback.textContent = 'تعذر تنزيل النسخة.';
  }
}

/* زرار الاسترجاع بيتفتح بس لما يكون في ملف مكتار وكلمة التأكيد مظبوطة.
   قبل كده الزرار كان متعطّل دايمًا — يعني مسار الاسترجاع من ملف ما كانش
   بيتنفّذ من الشاشة خالص. */
function refreshRestoreGate() {
  const fileInput = activeContainer?.querySelector('[data-role="restore-file"]');
  const confirmInput = activeContainer?.querySelector('[data-role="restore-confirm"]');
  const nameLabel = activeContainer?.querySelector('[data-role="restore-file-name"]');
  const button = activeContainer?.querySelector('[data-action="restore"]');
  const file = fileInput?.files?.[0] || null;

  if (nameLabel) {
    nameLabel.textContent = file ? file.name : 'مفيش ملف مختار';
  }

  if (!button) return;

  const ready = Boolean(file) && String(confirmInput?.value || '').trim() === 'استرجاع';

  button.disabled = !ready;
}

/* استرجاع من ملف — مدير · كلمة تأكيد · نسخة قبل الاسترجاع */
async function restoreFromFile() {
  const fileInput = activeContainer?.querySelector('[data-role="restore-file"]');
  const confirmInput = activeContainer?.querySelector('[data-role="restore-confirm"]');
  const feedback = activeContainer?.querySelector('[data-role="restore-feedback"]');
  const file = fileInput?.files?.[0];

  if (feedback) feedback.textContent = '';

  if (!file) {
    if (feedback) feedback.textContent = 'اختار ملف النسخة الأول.';
    return;
  }

  if (String(confirmInput?.value || '').trim() !== 'استرجاع') {
    if (feedback) feedback.textContent = 'اكتب كلمة استرجاع بالظبط.';
    return;
  }

  let parsed = null;

  try {
    parsed = JSON.parse(await file.text());
  } catch (error) {
    if (feedback) feedback.textContent = 'الملف مش JSON صالح.';
    return;
  }

  if (feedback) feedback.textContent = 'جارٍ الاسترجاع...';

  try {
    const response = await fetch('/api/backup/restore', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'استرجاع', data: parsed })
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const messages = {
        confirm_required: 'كلمة التأكيد مش مطابقة.',
        invalid_backup: 'الملف مش نسخة متوافقة أو ناقص — ما اتحفظش أي حاجة.',
        restore_failed: 'الاسترجاع فشل — الداتابيز رجعت لحالتها قبل المحاولة.',
        restore_too_large: 'النسخة دي أكبر من اللي البرنامج بيرجّعها في مرة واحدة. مفيش حاجة اتغيّرت. كلّم الدعم.',
        forbidden: 'الاسترجاع للمدير بس.'
      };

      if (feedback) feedback.textContent = messages[data.error] || 'تعذر الاسترجاع.';
      return;
    }

    if (feedback) feedback.textContent = data.full
      ? 'تم الاسترجاع الكامل. جارٍ إعادة التحميل...'
      : `تم الاسترجاع — ${data.products || 0} صنف. جارٍ إعادة التحميل...`;
    window.setTimeout(() => window.location.reload(), 900);
  } catch (error) {
    if (feedback) feedback.textContent = 'تعذر الاسترجاع.';
  }
}

async function downloadBackup() {
  const feedback = activeContainer?.querySelector('[data-role="backup-feedback"]');

  if (feedback) feedback.textContent = 'جارٍ تجهيز النسخة...';

  let backup = null;

  try {
    const response = await fetch('/api/backup/export', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });

    if (response.ok) backup = await response.json();
  } catch (error) {
    backup = null;
  }

  if (!backup || !backup.tables) {
    if (feedback) feedback.textContent = 'تعذر إنشاء النسخة الكاملة — جرّب تاني.';
    return;
  }

  let objectUrl = null;

  try {
    const content = JSON.stringify(backup, null, 2);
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

  /* الإعدادات بتحفظ الإعدادات بس. إرسال نسخة الأصناف اللي اتقرت وقت فتح
     الشاشة كان بيرجّع أسعار وتكاليف أي جهاز تاني لحقت تعدّل — والحفظ ده
     مالوش علاقة بالأصناف. السيرفر بيقبل products: [] وبيبعت الأصناف
     لشاشتها (product-form) اللي بتقرا نسخة جديدة قبل ما تحفظ. */
  const body = {
    settings: draftSettings,
    products: []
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

  if (key === 'tax_enabled') {
    value = target.checked ? '1' : '0';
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
  if (currentTab !== 'people') return;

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
      typeof user.role === 'string' && user.role.trim().length > 0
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

  if (activeContainer && currentTab === 'people') {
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
    updateUsersFeedback('كلمة السر لازم تكون 8 أحرف على الأقل.', true);
    passwordInput?.focus();
    return;
  }

  const knownRoles = Array.isArray(roles) && roles.length
    ? roles.map(item => item.name)
    : ['manager', 'cashier'];

  if (!knownRoles.includes(role)) {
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
    updateUsersFeedback('كلمة السر لازم تكون 8 أحرف على الأقل.', true);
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

    if (currentTab === 'people' && managerMode && !usersLoaded) {
      loadUsers();
    }

    /* render() بيعيد بناء اللوحة، فبيشيل اللي اتحمّل قبل كده. أي تبويب
       بيقرا من السيرفر لازم يتحمّل تاني بعد الرسم. */
    if (currentTab === 'safety' && managerMode) {
      loadSettingsShift();
      loadSafetyCopies();
    }

    if (currentTab === 'audit' && managerMode) {
      loadAuditLog();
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

    if (action === 'roles-reload') { loadRoles(); return; }
    if (action === 'role-new') { startNewRole(); return; }
    if (action === 'role-cancel-edit') { cancelEditRole(); return; }
    if (action === 'role-edit') { startEditRole(button.dataset.roleId); return; }
    if (action === 'role-delete') { deleteRole(button.dataset.roleId); return; }
    if (action === 'role-perm-toggle') {
      const rid = button.dataset.roleId;
      const perm = button.dataset.permission;
      const role = (roles || []).find(r => Number(r.id) === Number(rid));
      if (!role) return;
      const allowed = role.permissions?.find(p => p.permission === perm)?.allowed === true;
      rolesEditing = role;
      rolesDraftName = role.name || '';
      rolesDraftPerms = {};
      for (const p of (role.permissions || [])) {
        if (p && p.allowed) rolesDraftPerms[p.permission] = true;
      }
      rolesDraftPerms[perm] = !allowed;
      render();
      return;
    }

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

    if (action === 'audit-refresh') {
      loadAuditLog();
      return;
    }

    if (action === 'restore') {
      restoreFromFile();
      return;
    }

    if (action === 'snapshot-refresh') {
      loadSafetyCopies();
      return;
    }

    if (action === 'snapshot-recover') {
      recoverFromSnapshot(button.dataset.snapshotId);
      return;
    }

    if (action === 'snapshot-download') {
      downloadSnapshotFile(button.dataset.snapshotId);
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

    if (action === 'brand-reset') { resetBrandLogo(); return; }
    if (action === 'brand-save') { saveBrandIdentity(); return; }
    if (action === 'brand-defaults') { resetBrandIdentity(); return; }

    if (action === 'save') {
      saveChanges();
    }
  };

  inputHandler = event => {
    const target = event.target;

    if (target.dataset.action === 'brand-file' && target.files && target.files[0]) {
      uploadBrandLogo(target.files[0]);
      return;
    }

    if (target.dataset.brandColor) {
      brandDraft = { ...(brandDraft || {}), primary_color: String(target.value || '') };
      const text = activeContainer?.querySelector('[data-brand-field="primary_color"]');
      if (text) text.value = target.value;
      updateBrandLive();
      return;
    }

    if (target.dataset.brandField) {
      brandDraft = { ...(brandDraft || {}), [target.dataset.brandField]: String(target.value || '') };
      updateBrandLive();
      return;
    }

    if (target.dataset.role === 'restore-file' || target.dataset.role === 'restore-confirm') {
      refreshRestoreGate();
      return;
    }

    if (target.dataset.action === 'notif-setting-toggle') {
      toggleNotificationSetting(target.dataset.type, target.checked === true);
      return;
    }

    if (target.name === 'role_name') {
      rolesDraftName = target.value;
      return;
    }

    if (target.type === 'checkbox' && target.name === 'permission') {
      const key = target.value;
      rolesDraftPerms = { ...rolesDraftPerms, [key]: target.checked };
      return;
    }

    if (target.dataset.action === 'user-role-change') {
      changeUserRole(target.dataset.userId, target.value);
      return;
    }

    if (!target.matches('[data-setting]')) return;
    updateDraftField(target);
    syncIdentityPreview(target.dataset.setting, target.value);
  };

  submitHandler = event => {
    const form = event.target;

    if (!activeContainer?.contains(form)) return;

    if (form.matches('[data-role-form]')) {
      event.preventDefault();
      saveRole();
      return;
    }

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

  openTabHandler = event => {
    const tabId = event?.detail?.tab;
    if (!tabId || !activeContainer) return;
    switchTab(tabId);
  };

  document.addEventListener('misk:themechange', themeChangeHandler);
  document.addEventListener('misk:opentab', openTabHandler);

  render();

  if (!hasState(currentState)) {
    loadState();
  } else if (currentTab === 'people' && managerMode) {
    loadUsers();
    loadRoles();
  }

  /* التبويب اللي بيتفتح على طول (من غير ضغط) لازم يحمّل بياناته هو كمان —
     وإلا شاشة الوردية ونسخ الأمان بيفضلوا على «جارٍ التحميل». */
  if (currentTab === 'safety' && managerMode) {
    loadSettingsShift();
    loadSafetyCopies();
  }

  if (currentTab === 'audit' && managerMode) {
    loadAuditLog();
  }

  refreshRestoreGate();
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

  if (openTabHandler) {
    document.removeEventListener('misk:opentab', openTabHandler);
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
  openTabHandler = null;

  loading = false;
  loadError = '';
  dirty = false;
  currentTab = 'store';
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
