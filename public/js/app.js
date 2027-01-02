'use strict';

import { initTheme } from './theme.js';
import { loadRole, roleLabel } from './role.js';
import { menuIcon } from './menu-icons.js';

import {
  ROUTES,
  getRoutes,
  canAccessRoute,
  initRouter,
  navigate,
  getCurrentRoute
} from './router.js';

import { fixNumbers } from './format.js';
import { initNumberInputs } from './number-input.js';

// أي 401 من الـAPI معناها الجلسة انتهت أو مفيش تسجيل دخول → صفحة الدخول
const nativeFetch = window.fetch.bind(window);

window.fetch = async (input, init) => {
  const response = await nativeFetch(input, init);
  const url = typeof input === 'string' ? input : (input && input.url) || '';

  if (
    response.status === 401 &&
    url.includes('/api/') &&
    !url.includes('/api/login') &&
    !location.pathname.endsWith('/login.html')
  ) {
    location.replace('/login.html');
  }

  return response;
};

const root = document.getElementById('app');

if (!root) {
  throw new Error('Misk: application root #app was not found.');
}

// رقم نسخة أصول الشاشات — يترفع مع كل نشر عشان الكاش ما يرجّعش نسخة قديمة
const ASSET_VERSION = '75';

const MOBILE_ROUTES = ['dashboard', 'sale', 'stock', 'invoices'];

// أسماء مختصرة لشريط الموبايل بس — نفس الكلمة المستخدمة في البرنامج، مش مصطلح جديد.
// الطويلة «الفواتير والمرتجعات» و«لوحة التحكم» مش بتفوت في خانة واحدة على 12px.
const MOBILE_LABELS = {
  dashboard: 'التحكم',
  invoices: 'الفواتير'
};

function mobileLabel(route) {
  return MOBILE_LABELS[route.id] || route.label;
}

/* كل صفحة بتتحمّل بنسخة ASSET_VERSION، وإلا المتصفح بيفضل على نسخة قديمة
   من ملف الصفحة حتى بعد النشر (الـimport بمسار ثابت) */
const pageModule = (path) => import(`${path}?v=${ASSET_VERSION}`);

const PAGES = {
  dashboard: () => pageModule('/pages/dashboard.js'),
  sale: () => pageModule('/pages/sale.js'),
  stock: () => pageModule('/pages/stock.js'),
  invoices: () => pageModule('/pages/returns.js'),
  customers: () => pageModule('/pages/customers.js'),
  suppliers: () => pageModule('/pages/suppliers.js'),
  expenses: () => pageModule('/pages/expenses.js'),
  settings: () => pageModule('/pages/settings.js'),

  products: () => pageModule('/pages/products.js'),
  returns: () => pageModule('/pages/returns.js'),
  purchases: () => pageModule('/pages/purchases.js'),
  reports: () => pageModule('/pages/reports.js')
};

const PAGE_STYLES = {
  dashboard: '/css/dashboard.css',
  stock: '/css/stock.css',
  products: '/css/products.css',
  sale: '/css/sale.css',
  returns: '/css/returns.css',
  invoices: '/css/returns.css',
  purchases: '/css/purchases.css',
  suppliers: '/css/suppliers.css',
  customers: '/css/customers.css',
  expenses: '/css/expenses.css',
  reports: '/css/reports.css',
  settings: '/css/settings.css'
};

function loadPageStyles(route) {
  document.querySelectorAll('link[data-page-style]').forEach(link => link.remove());
  const href = PAGE_STYLES[route];
  if (!href) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `${href}?v=${ASSET_VERSION}`;
  link.dataset.pageStyle = route;
  document.head.appendChild(link);

  // طبقة التصميم لازم تتحمّل بعد CSS الشاشة عشان قواعد الجداول والكروت تكسب
  const uiLayer = document.getElementById('misk-ui-css');

  if (uiLayer) document.head.appendChild(uiLayer);
}

let activePageModule = null;
let pageGeneration = 0;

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

// أيقونات Lucide كـinline SVG (بدل صور الإيموجي)
const ICONS = {
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1-2-1Z"/><path d="M16 8H8"/><path d="M16 12H8"/><path d="M13 16H8"/>',
  boxes: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/><path d="m7.5 4.5 9 5"/>',
  'shopping-cart': '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.72a2 2 0 0 0 2-1.58L22 7H5.12"/>',
  'rotate-ccw': '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  truck: '<path d="M10 17h4V5H2v12h3"/><path d="M14 9h4l4 4v4h-3"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="17.5" r="2.5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  wallet: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/><path d="M16 14h.01"/>',
  'chart-column': '<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  settings: '<path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06-1.7 2.94-.08-.02a1.65 1.65 0 0 0-1.7.3l-.07.05h-3.4l-.05-.07a1.65 1.65 0 0 0-1.7-.3l-.08.02-1.7-2.94.06-.06A1.65 1.65 0 0 0 9.7 15l-.03-.08V11l.03-.08a1.65 1.65 0 0 0-.33-1.82l-.06-.06 1.7-2.94.08.02a1.65 1.65 0 0 0 1.7-.3l.07-.05h3.4l.05.07a1.65 1.65 0 0 0 1.7.3l.08-.02 1.7 2.94-.06.06a1.65 1.65 0 0 0-.33 1.82l.03.08v3.92Z"/>',
  package: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/><path d="m7.5 5.5 9 5"/>',
  'user-round': '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  'log-out': '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>'
};

function iconSvg(name, size = 18) {
  const body = ICONS[name] || ICONS.package;
  return `<svg class="nav-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

function iconTile(icon, className = '') {
  return `
    <span class="ico-tile ${className}" aria-hidden="true">
      ${iconSvg(icon, 18)}
    </span>
  `;
}

function routeButton(route, active, mobile = false) {
  const current = active === route.id;
  const iconSize = mobile ? 22 : 26;
  const label = mobile ? mobileLabel(route) : route.label;

  return `
    <button
      type="button"
      class="${mobile ? 'mobile-nav-item' : 'nav-item'}"
      data-route="${route.id}"
      ${current ? 'aria-current="page"' : ''}
      aria-label="${escapeHtml(label)}"
    >
      <span class="ico-tile" aria-hidden="true">
        ${menuIcon(route.id, iconSize)}
      </span>
      <span>${escapeHtml(label)}</span>
    </button>
  `;
}

/* رسائل التحقق بالعربي بدل رسائل المتصفح الإنجليزي */
const VALIDATION_LABELS = {
  username: 'اسم المستخدم',
  password: 'كلمة السر',
  new_password: 'كلمة السر',
  current_password: 'كلمة السر الحالية',
  confirm_password: 'تأكيد كلمة السر',
  role: 'نوع الحساب',
  name: 'الاسم',
  amount: 'المبلغ',
  reason: 'السبب',
  note: 'الملاحظة',
  qty: 'الكمية',
  phone: 'التليفون'
};

function fieldLabel(el) {
  const labelled = el.closest('label')?.querySelector('span');
  const text = labelled?.textContent?.trim();
  if (text) return text;

  const byFor = el.id ? document.querySelector(`label[for="${el.id}"]`) : null;
  const byForText = byFor?.textContent?.trim();
  if (byForText) return byForText;

  return VALIDATION_LABELS[el.name] || 'الحقل';
}

function arabicValidityMessage(el) {
  const label = fieldLabel(el);
  const value = el.validity;

  if (value.valueMissing) return `${label} مطلوب.`;
  if (value.tooShort) return `${label} لازم ${el.minLength} حروف على الأقل.`;
  if (value.tooLong) return `${label} أطول من المسموح.`;
  if (value.rangeUnderflow) return `${label} لازم يكون ${el.min} أو أكتر.`;
  if (value.rangeOverflow) return `${label} لازم يكون ${el.max} أو أقل.`;
  if (value.stepMismatch) return `${label} لازم يكون بخطوات صحيحة.`;
  if (value.badInput) return `${label} مش رقم صحيح.`;
  if (value.typeMismatch) return `${label} مش بالشكل المطلوب.`;
  if (value.patternMismatch) return `${label} مش بالشكل المطلوب.`;
  return `${label} غير صالح.`;
}

document.addEventListener('invalid', event => {
  const el = event.target;

  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) {
    return;
  }

  el.setCustomValidity(arabicValidityMessage(el));
  el.addEventListener('input', () => el.setCustomValidity(''), { once: true });
  el.addEventListener('change', () => el.setCustomValidity(''), { once: true });
}, true);

const SHELL_MOBILE_MQ = '(max-width: 760px)';

function isMobileShell() {
  return window.matchMedia(SHELL_MOBILE_MQ).matches;
}

function bindRouteButtons(scope) {
  scope.querySelectorAll('[data-route]').forEach(button => {
    button.addEventListener('click', () => {
      navigate(button.dataset.route);
    });
  });
}

let shellSettings = {};

function shopLabel() {
  const name = String(shellSettings.shop_name || '').trim();
  return name || 'إدارة المحل والمبيعات';
}

function applyShopIdentity() {
  const name = String(shellSettings.shop_name || '').trim();
  document.title = name ? `${name} | إدارة المحل` : 'مسك | إدارة المحل';
}

function sidebarHtml(active) {
  return `
    <aside class="sidebar" aria-label="القائمة الرئيسية">
      <div class="brand">
        <img class="brand-logo" data-brand-logo src="/brand/misk-word-cream.png" alt="مسك للعطور" width="900" height="420">
        <span class="sidebar-tagline" data-brand-tagline hidden></span>
      </div>

      <p class="nav-caption">القائمة الرئيسية</p>

      <nav class="nav-list">
        ${getRoutes().map(route => routeButton(route, active)).join('')}
      </nav>

      <div class="sidebar-footer">
        <button type="button" class="account-switch" id="accountSwitch"
          data-menu-placement="above"
          aria-haspopup="menu" aria-expanded="false" aria-controls="accountMenu">
          <img class="account-avatar" src="/icons/misk-mark-128.png" alt="" aria-hidden="true" width="26" height="26">
          <span class="account-meta"><strong>مسك</strong></span>
          <span class="account-chevron" aria-hidden="true">▾</span>
        </button>
      </div>
    </aside>
  `;
}

/* ============================================================
   حالة الشريط العلوي — المستخدم + الوردية
   ============================================================ */
let currentUser = null;
let currentShift = null;

function formatShiftTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(date);
}

async function loadMe() {
  try {
    const response = await fetch('/api/me', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) return null;
    const body = await response.json().catch(() => null);
    currentUser = body?.user || body || null;
    return currentUser;
  } catch {
    return null;
  }
}

async function loadCurrentShift() {
  try {
    const response = await fetch('/api/shifts/current', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) return null;
    const body = await response.json().catch(() => null);
    currentShift = body?.shift || body || null;
    return currentShift;
  } catch {
    return null;
  }
}

async function refreshTopbarState() {
  await Promise.all([loadMe(), loadCurrentShift()]);


  await loadNotifications();
  startNotificationsPolling();
  if (typeof renderShell === 'function') {
    renderShell();
  }
}

/* ============================================================
   الإشعارات
   ============================================================ */
let notifications = { items: [], unread: 0 };
let notificationsTimer = null;
let notifPanelOpen = false;

async function loadNotifications() {
  try {
    const response = await fetch('/api/notifications?limit=20', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) return;
    const body = await response.json().catch(() => null);
    if (!body) return;
    notifications = {
      items: Array.isArray(body.items) ? body.items : [],
      unread: Number(body.unread_count || 0)
    };
    updateNotifUI();
  } catch {
    // صامت
  }
}

/* تحديث جرس الإشعارات في مكانه — من غير إعادة رسم الشل.
   إعادة رسم الشل بتشيل الصفحة المفتوحة (فورم، نافذة، تمرير، كتابة). */
function updateNotifUI() {
  const bell = root?.querySelector('[data-topbar-bell]');

  if (bell) {
    const count = Number(notifications.unread) || 0;
    let badge = bell.querySelector('.topbar-bell-count');

    if (count > 0) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'topbar-bell-count';
        bell.appendChild(badge);
      }

      badge.innerHTML = `<bdi dir="ltr">${escapeHtml(String(count))}</bdi>`;
    } else if (badge) {
      badge.remove();
    }

    bell.setAttribute('aria-expanded', notifPanelOpen ? 'true' : 'false');
  }

  const actions = root?.querySelector('.topbar-actions');

  if (!actions) return;

  const current = actions.querySelector('[data-notif-panel]');
  const html = renderNotificationsPanel();

  if (!html) {
    if (current) current.remove();
    return;
  }

  if (current) {
    current.outerHTML = html;
  } else {
    actions.insertAdjacentHTML('beforeend', html);
  }
}

function startNotificationsPolling() {
  if (notificationsTimer) clearInterval(notificationsTimer);
  notificationsTimer = setInterval(() => { loadNotifications(); }, 60000);
}

function stopNotificationsPolling() {
  if (notificationsTimer) {
    clearInterval(notificationsTimer);
    notificationsTimer = null;
  }
}

function notifSeverityIcon(severity) {
  if (severity === 'danger') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10"/>
      <path d="M12 8v5"/>
      <path d="M12 16.5v.01"/>
    </svg>`;
  }
  if (severity === 'warn') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/>
      <path d="M12 9v4"/>
      <path d="M12 17h.01"/>
    </svg>`;
  }
  return `<svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="10"/>
    <path d="M12 16v-4"/>
    <path d="M12 8h.01"/>
  </svg>`;
}

function notifTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    hour: '2-digit', minute: '2-digit', hour12: true
  }).format(d);
}

function notifDateKey(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(d);
}

function notifEntityHash(kind) {
  if (kind === 'product') return '#inventory';
  if (kind === 'customer') return '#customers';
  if (kind === 'shift') return '#sale';
  if (kind === 'supplier') return '#suppliers';
  if (kind === 'expense') return '#expenses';
  if (kind === 'return') return '#returns';
  return '#';
}

function renderNotificationRow(item) {
  const severity = item.severity || 'info';
  return `
    <button type="button"
      class="notif-row notif-row--${escapeHtml(severity)} ${item.read_at ? 'is-read' : ''}"
      data-action="notif-open"
      data-notif-id="${escapeHtml(item.id)}"
      data-notif-hash="${escapeHtml(notifEntityHash(item.entity_kind))}">
      <span class="notif-row-icon" aria-hidden="true">${notifSeverityIcon(severity)}</span>
      <span class="notif-row-main">
        <strong class="notif-row-title">${escapeHtml(item.title)}</strong>
        <span class="notif-row-body">${escapeHtml(item.body || '')}</span>
        <span class="notif-row-time"><bdi dir="ltr">${escapeHtml(notifTime(item.created_at))}</bdi></span>
      </span>
      <span class="notif-row-open">فتح</span>
    </button>
  `;
}

function renderNotificationsPanel() {
  if (!notifPanelOpen) return '';

  const items = Array.isArray(notifications.items) ? notifications.items : [];
  const todayKey = notifDateKey(new Date().toISOString());

  const today = [];
  const older = [];
  for (const item of items) {
    if (notifDateKey(item.created_at) === todayKey) today.push(item);
    else older.push(item);
  }

  return `
    <div class="notif-panel" role="dialog" aria-label="الإشعارات" data-notif-panel>
      <div class="notif-panel-head">
        <strong>الإشعارات</strong>
        <button type="button" class="notif-mark-all"
          data-action="notif-mark-all">تعليم الكل كمقروء</button>
      </div>

      ${items.length === 0
        ? `<div class="notif-empty">مفيش إشعارات جديدة</div>`
        : `
          ${today.length ? `
            <div class="notif-group-title">النهاردة</div>
            <div class="notif-group">${today.map(renderNotificationRow).join('')}</div>
          ` : ''}
          ${older.length ? `
            <div class="notif-group-title">أقدم</div>
            <div class="notif-group">${older.map(renderNotificationRow).join('')}</div>
          ` : ''}
        `}
    </div>
  `;
}

async function markNotificationsRead(ids) {
  try {
    const response = await fetch('/api/notifications/read', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(Array.isArray(ids) ? { ids } : { all: true })
    });
    if (!response.ok) return;
    await loadNotifications();
  } catch {
    // صامت
  }
}

function toggleNotifPanel() {
  notifPanelOpen = !notifPanelOpen;
  updateNotifUI();
}

function closeNotifPanel() {
  if (!notifPanelOpen) return;
  notifPanelOpen = false;
  updateNotifUI();
}

/* مستمعات لوحة الإشعارات — تُسجّل مرة واحدة */
document.addEventListener('click', event => {
  const toggle = event.target.closest('[data-action="toggle-notifications"]');
  if (toggle) {
    toggleNotifPanel();
    return;
  }

  const markAll = event.target.closest('[data-action="notif-mark-all"]');
  if (markAll) {
    markNotificationsRead(null);
    return;
  }

  const openRow = event.target.closest('[data-action="notif-open"]');
  if (openRow) {
    const id = Number(openRow.dataset.notifId);
    if (Number.isInteger(id) && id > 0) markNotificationsRead([id]);
    const hash = openRow.dataset.notifHash || '';
    if (hash && hash !== '#') {
      closeNotifPanel();
      window.location.hash = hash;
    }
    return;
  }

  if (!notifPanelOpen) return;
  if (event.target.closest('[data-notif-panel]')) return;
  closeNotifPanel();
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && notifPanelOpen) closeNotifPanel();
});

/* تغيّر الوردية: الشاشات بتقول للهيدر يحدّث شارة الوردية في مكانها،
   من غير ما يعيد رسم الشل كله (إعادة الرسم بتشيل الصفحة المفتوحة). */
document.addEventListener('misk:shiftchanged', event => {
  const chip = document.querySelector('[data-topbar-shift]');
  const status = event.detail?.status;
  const open = status === 'open';

  currentShift = open
    ? { status: 'open', opened_at: event.detail?.opened_at || null }
    : null;

  if (!chip) return;

  chip.textContent = open
    ? `وردية مفتوحة من ${formatShiftTime(event.detail?.opened_at)}`
    : 'مفيش وردية مفتوحة';
  chip.classList.toggle('chip-ok', open);
  chip.classList.toggle('chip-bad', !open);
});

/* سطر وصف الصفحة: الشاشات بتبعت نصها هنا بعد الرسم */
document.addEventListener('misk:pagesubtitle', event => {
  const element = document.querySelector('[data-page-subtitle]');
  if (!element) return;

  const text = String(event.detail?.text || '').trim();
  element.textContent = text;
  element.hidden = !text;
});


function topbarHtml(active) {
  const userName = currentUser?.username || currentUser?.name || '';
  const userRole = accountRoleLabel(currentUser?.role);

  const shiftOpen = currentShift?.status === 'open';
  const shiftLabel = shiftOpen
    ? `وردية مفتوحة من ${escapeHtml(formatShiftTime(currentShift.opened_at))}`
    : 'مفيش وردية مفتوحة';

  return `
    <header class="topbar">
      <div class="topbar-brand">
        <img class="topbar-logo" data-brand-logo src="/brand/misk-word-purple.png" alt="مسك للعطور" width="900" height="420">
        <span class="topbar-tagline" data-brand-tagline hidden></span>
      </div>

      <div class="topbar-actions">
        <span class="topbar-shift chip ${shiftOpen ? 'chip-ok' : 'chip-bad'}"
          data-topbar-shift>
          ${shiftLabel}
        </span>

        <span class="topbar-user chip"
          data-topbar-user>
          <bdi dir="ltr">${escapeHtml(userName)}</bdi>
          <span class="topbar-user-role">${escapeHtml(userRole)}</span>
        </span>

        <button type="button" class="topbar-bell"
          data-topbar-bell
          data-action="toggle-notifications"
          aria-label="الإشعارات${Number(notifications.unread) > 0 ? '، ' + escapeHtml(String(notifications.unread)) + ' إشعار' : ''}"
          aria-haspopup="dialog"
          aria-expanded="${notifPanelOpen ? 'true' : 'false'}">
          <span class="topbar-bell-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none"
              stroke="currentColor" stroke-width="1.8"
              stroke-linecap="round" stroke-linejoin="round">
              <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/>
              <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
            </svg>
          </span>
          ${Number(notifications.unread) > 0
            ? `<span class="topbar-bell-count" aria-hidden="true"><bdi dir="ltr">${escapeHtml(String(notifications.unread))}</bdi></span>`
            : ''}
        </button>

        ${renderNotificationsPanel()}
      </div>

      <button type="button" class="topbar-account" id="accountSwitchMobile"
        data-menu-placement="below"
        aria-haspopup="menu" aria-expanded="false" aria-controls="accountMenu"
        aria-label="الحساب والخروج">
        <img class="account-avatar" src="/icons/misk-mark-128.png" alt="" aria-hidden="true" width="26" height="26">
      </button>
    </header>
  `;
}

function mobileMoreSheetHtml() {
  const moreRoutes = getRoutes().filter(
    route => !MOBILE_ROUTES.includes(route.id)
  );

  return `
    <div class="mobile-more-backdrop" data-more-backdrop hidden>
      <section
        id="mobileMoreSheet"
        class="mobile-more-sheet"
        data-more-sheet
        role="dialog"
        aria-modal="true"
        aria-labelledby="mobile-more-title"
      >
        <h2 id="mobile-more-title">المزيد</h2>

        <nav class="mobile-more-list" aria-label="صفحات إضافية">
          ${moreRoutes.map(route => `
            <button
              type="button"
              class="mobile-more-item"
              data-more-route="${route.id}"
            >
              <span class="ico-tile">${menuIcon(route.id, 22)}</span>
              <span>${escapeHtml(route.label)}</span>
            </button>
          `).join('')}
        </nav>
      </section>
    </div>
  `;
}

function mobileNavHtml(active) {
  return `
    <nav class="bottom-nav" aria-label="التنقل السريع">
      ${getRoutes()
        .filter(route => MOBILE_ROUTES.includes(route.id))
        .map(route => routeButton(route, active, true))
        .join('')}

      <button
        type="button"
        class="mobile-nav-item"
        data-more-toggle
        aria-label="المزيد"
        aria-haspopup="dialog"
        aria-expanded="false"
        aria-controls="mobileMoreSheet"
      >
        <span class="ico-tile" aria-hidden="true">
          <svg class="nav-icon" width="18" height="18"
            viewBox="0 0 24 24" fill="none"
            stroke="currentColor" stroke-width="2"
            stroke-linecap="round" stroke-linejoin="round"
            focusable="false">
            <circle cx="5" cy="12" r="1"/>
            <circle cx="12" cy="12" r="1"/>
            <circle cx="19" cy="12" r="1"/>
          </svg>
        </span>
        <span>المزيد</span>
      </button>
    </nav>
  `;
}

async function mountRoute(route) {
  const generation = ++pageGeneration;
  const container = root.querySelector('#screen');

  if (activePageModule) {
    try {
      activePageModule.unmount?.();
    } catch (error) {
      console.error('Misk: page unmount failed.', error);
    }
    activePageModule = null;
  }

  if (!container) return;

  if (!canAccessRoute(route)) {
    container.innerHTML = `
      <section class="page-placeholder page-forbidden" role="alert" dir="rtl">
        <h1>مش مسموح</h1>
        <p>الصفحة دي مش ضمن صلاحيات حسابك. كلّم المدير لو محتاج تدخلها.</p>
        <button type="button" data-forbidden-home>الرجوع للوحة التحكم</button>
      </section>
    `;

    container.querySelector('[data-forbidden-home]')?.addEventListener('click', () => {
      navigate('dashboard');
    });

    return;
  }

  const loader = PAGES[route];

  if (!loader) {
    container.innerHTML = `
      <section class="page-placeholder" role="status">
        <p>الصفحة دي لسه مش متاحة.</p>
      </section>
    `;
    return;
  }

  container.innerHTML = `
    <div class="page-loading" role="status" aria-live="polite">
      جاري تحميل الصفحة...
    </div>
  `;

  try {
    const pageModule = await loader();

    if (generation !== pageGeneration) return;

    activePageModule = pageModule;
    await pageModule.mount(container, null);
  } catch (error) {
    if (generation !== pageGeneration) return;

    console.error(`Misk: failed to load page "${route}".`, error);
    container.innerHTML = `
      <section class="page-error" role="alert">
        تعذّر تحميل الصفحة. حاول إعادة تحميل التطبيق.
      </section>
    `;
  }
}

let accountMenuOpen = false;
let accountTrigger = null;

let accountUsers = [];
let currentAccount = null;
let accountDataLoaded = false;
let accountEventsBound = false;
let selectedAccountUsername = '';
let accountModalPreviousFocus = null;

function accountRoleLabel(role) {
  return roleLabel(role);
}

function accountRoleClass(role) {
  return role === 'manager' ? 'manager' : 'cashier';
}

function accountInitial(username) {
  const value = String(username || '').trim();
  return escapeHtml(value ? value.charAt(0).toUpperCase() : '؟');
}

function accountAvatarHtml(username, role, sizeClass = '') {
  return `
    <span class="acc-avatar ${sizeClass}" aria-hidden="true">
      ${accountInitial(username)}
    </span>
  `;
}

function accountRoleBadge(role) {
  return `
    <span class="acc-role acc-role--${accountRoleClass(role)}">
      ${escapeHtml(accountRoleLabel(role))}
    </span>
  `;
}

async function loadAccountData() {
  if (accountDataLoaded) return;
  accountDataLoaded = true;

  try {
    const meResponse = await fetch('/api/me');

    if (!meResponse.ok) {
      throw new Error('Failed to load current account');
    }

    const meData = await meResponse.json();

    currentAccount = meData.user && typeof meData.user.username === 'string'
      ? meData.user
      : null;

    accountUsers = [];

    try {
      const usersResponse = await fetch('/api/users');

      if (usersResponse.ok) {
        const usersData = await usersResponse.json();
        accountUsers = Array.isArray(usersData.users)
          ? usersData.users.filter(user =>
              user &&
              typeof user.username === 'string' &&
              typeof user.role === 'string'
            )
          : [];
      } else if (usersResponse.status !== 403) {
        throw new Error('Failed to load accounts');
      }
    } catch (error) {
      accountUsers = [];
      if (error.message === 'Failed to load accounts') console.error(error);
    }

    renderAccountUI();
  } catch (error) {
    accountDataLoaded = false;
    console.error('Account loading error:', error);
  }
}

function renderAccountUI() {
  const menu = document.getElementById('accountMenu');

  if (menu) {
    menu.innerHTML = accountMenuContentHtml();
  }

  document.querySelectorAll('#accountSwitch, #accountSwitchMobile')
    .forEach(trigger => {
      const name = trigger.querySelector('.account-meta strong');

      if (name && currentAccount) {
        name.textContent = currentAccount.username;
      }
    });
}

function accountMenuContentHtml() {
  const currentUsername = currentAccount?.username || '';
  const currentRole = currentAccount?.role || '';

  const otherUsers = accountUsers.filter(user =>
    user.username !== currentUsername
  );

  return `
    <div class="acc-current">
      ${accountAvatarHtml(currentUsername, currentRole)}
      <span class="acc-current-info">
        <strong><bdi dir="ltr">${escapeHtml(currentUsername || 'الحساب الحالي')}</bdi></strong>
        ${currentAccount ? accountRoleBadge(currentRole) : ''}
      </span>
    </div>

    ${
      otherUsers.length
        ? `
          <div class="acc-menu-divider"></div>
          <div class="acc-menu-label">تبديل الحساب</div>

          ${otherUsers.map(user => `
            <button
              type="button"
              class="account-menu-item acc-menu-user"
              data-switch="${escapeHtml(user.username)}"
            >
              ${accountAvatarHtml(user.username, user.role)}
              <span class="acc-menu-user-info">
                <strong><bdi dir="ltr">${escapeHtml(user.username)}</bdi></strong>
                ${accountRoleBadge(user.role)}
              </span>
            </button>
          `).join('')}
        `
        : ''
    }

    <div class="acc-menu-divider"></div>

    

    <a class="account-menu-item" href="/login.html" data-account="logout">
      ${iconSvg('log-out', 16)}
      <span>خروج</span>
    </a>
  `;
}

function accountMenuHtml() {
  return `
    <div class="account-menu" id="accountMenu" role="menu" hidden>
      ${accountMenuContentHtml()}
    </div>
  `;
}

function closeAccountMenu() {
  const menu = document.getElementById('accountMenu');
  if (!menu) return;
  accountMenuOpen = false;
  menu.hidden = true;
  document.querySelectorAll('#accountSwitch, #accountSwitchMobile').forEach(button => {
    button.setAttribute('aria-expanded', 'false');
  });
  accountTrigger = null;
}

function openAccountMenu(trigger) {
  const menu = document.getElementById('accountMenu');
  if (!menu) return;

  accountMenuOpen = true;
  accountTrigger = trigger;
  menu.hidden = false;
  trigger.setAttribute('aria-expanded', 'true');

  const rect = trigger.getBoundingClientRect();
  const width = menu.offsetWidth || 220;
  const height = menu.offsetHeight;
  const viewport = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const edge = 10;
  const gap = 8;

  // افتح القائمة شمال الشريط الجانبي بالكامل
  let right = viewport - rect.left + gap;

  // حافظ على القائمة داخل حدود الشاشة
  right = Math.min(
    Math.max(edge, right),
    viewport - width - edge
  );

  menu.style.right = `${right}px`;
  menu.style.left = 'auto';

  if (trigger.dataset.menuPlacement === 'below') {
    menu.style.bottom = 'auto';
    menu.style.top = `${Math.round(rect.bottom + gap)}px`;
  } else {
    const spaceBelow = viewportHeight - rect.bottom - edge;
    const spaceAbove = rect.top - edge;

    if (spaceAbove >= height + gap || spaceAbove > spaceBelow) {
      menu.style.top = 'auto';
      menu.style.bottom = `${Math.round(viewportHeight - rect.top + gap)}px`;
    } else {
      menu.style.bottom = 'auto';
      menu.style.top = `${Math.round(rect.bottom + gap)}px`;
    }
  }
}

function closeAccountModal() {
  const modal = document.getElementById('accountSwitchModal');
  if (!modal) return;

  modal.remove();
  selectedAccountUsername = '';

  if (accountModalPreviousFocus?.isConnected) {
    accountModalPreviousFocus.focus();
  }

  accountModalPreviousFocus = null;
}

function openAddUserFromAccountModal() {
  try {
    localStorage.setItem('misk-settings-tab', 'people');
  } catch {}

  closeAccountModal();

  if (location.hash === '#/settings') {
    // إحنا جوّه الإعدادات أصلاً — الهاش مش هيتغيّر، فالتبويب يتفتح بالحدث
    document.dispatchEvent(new CustomEvent('misk:opentab', {
      detail: { tab: 'people' }
    }));
    return;
  }

  location.hash = '#/settings';
}

function selectAccountForSwitch(username) {
  const user = accountUsers.find(item => item.username === username);

  if (!user || user.username === currentAccount?.username) return;

  selectedAccountUsername = user.username;

  const modal = document.getElementById('accountSwitchModal');
  if (!modal) return;

  modal.querySelectorAll('[data-modal-user]').forEach(button => {
    const selected = button.dataset.modalUser === username;

    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });

  const passwordArea = modal.querySelector('[data-account-password-area]');
  passwordArea.hidden = false;

  const password = modal.querySelector('[data-account-password]');
  password.value = '';
  password.disabled = false;

  const submit = modal.querySelector('[data-account-submit]');
  submit.disabled = true;
  submit.textContent = 'دخول';

  const error = modal.querySelector('[data-account-error]');
  error.textContent = '';

  password.focus();
}

function accountSwitchModalHtml() {
  const isManagerUser = currentAccount?.role === 'manager';

  return `
    <div class="acc-overlay" id="accountSwitchModal">
      <section
        class="acc-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="acc-modal-title"
        aria-describedby="acc-modal-description"
      >
        <header class="acc-modal-header">
          <h2 id="acc-modal-title">تبديل الحساب</h2>
          <p id="acc-modal-description">
            اختر الحساب اللي عايز تدخل بيه — كلمة المرور تُكتب كل مرة.
          </p>
        </header>

        <div class="acc-modal-users">
          ${accountUsers.map(user => {
            const isCurrent =
              user.username === currentAccount?.username;

            return `
              <button
                type="button"
                class="acc-modal-user ${isCurrent ? 'is-current' : ''}"
                data-modal-user="${escapeHtml(user.username)}"
                aria-pressed="false"
                ${isCurrent ? 'disabled aria-current="true"' : ''}
              >
                ${accountAvatarHtml(user.username, user.role)}
                <span class="acc-modal-user-info">
                  <strong><bdi dir="ltr">${escapeHtml(user.username)}</bdi></strong>
                  ${accountRoleBadge(user.role)}
                </span>
                ${
                  isCurrent
                    ? '<span class="acc-current-badge">نشط الآن</span>'
                    : '<span class="acc-check" aria-hidden="true">✓</span>'
                }
              </button>
            `;
          }).join('')}
        </div>

        <form class="acc-password-area" data-account-password-area hidden>
          <label for="acc-switch-password">كلمة المرور</label>

          <input
            id="acc-switch-password"
            type="password"
            data-account-password
            autocomplete="new-password"
            dir="ltr"
            required
          >

          <p class="acc-error" data-account-error role="alert"></p>

          <button
            type="submit"
            class="acc-submit"
            data-account-submit
            disabled
          >
            دخول
          </button>
        </form>

        <footer class="acc-modal-actions">
          <button type="button" class="acc-cancel" data-modal-cancel>
            إلغاء
          </button>

          <a href="/login.html" class="acc-logout">
            تسجيل الخروج
          </a>

          ${isManagerUser ? `
            <button type="button" class="acc-add-user" data-acc-add-user>
              + إضافة مستخدم جديد
            </button>
          ` : ''}
        </footer>
      </section>
    </div>
  `;
}

function openAccountSwitchModal(username) {
  closeAccountMenu();

  const existing = document.getElementById('accountSwitchModal');
  if (existing) existing.remove();

  accountModalPreviousFocus = document.activeElement;

  document.body.insertAdjacentHTML('beforeend', accountSwitchModalHtml());

  const modal = document.getElementById('accountSwitchModal');
  if (!modal) return;

  modal.addEventListener('click', event => {
    if (event.target === modal) {
      closeAccountModal();
      return;
    }

    const userButton = event.target.closest('[data-modal-user]');
    if (userButton && !userButton.disabled) {
      selectAccountForSwitch(userButton.dataset.modalUser);
      return;
    }

    if (event.target.closest('[data-modal-cancel]')) {
      closeAccountModal();
      return;
    }

    if (event.target.closest('[data-acc-add-user]')) {
      openAddUserFromAccountModal();
    }
  });

  const form = modal.querySelector('.acc-password-area');

  form.addEventListener('input', () => {
    const password = modal.querySelector('[data-account-password]');
    modal.querySelector('[data-account-submit]').disabled =
      !selectedAccountUsername || !password.value.trim();
  });

  form.addEventListener('submit', submitAccountSwitch);

  modal.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;

    const focusable = [...modal.querySelectorAll(
      'button:not(:disabled), input:not(:disabled), a[href]'
    )].filter(element => element.offsetParent !== null);

    if (!focusable.length) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  const firstAvailable = modal.querySelector(
    '.acc-modal-user:not(:disabled)'
  );

  if (firstAvailable) {
    firstAvailable.focus();
  } else {
    modal.querySelector('[data-modal-cancel]').focus();
  }

  if (username) {
    selectAccountForSwitch(username);
  }
}

async function submitAccountSwitch(event) {
  event.preventDefault();

  const modal = document.getElementById('accountSwitchModal');
  if (!modal || !selectedAccountUsername) return;

  const passwordInput = modal.querySelector('[data-account-password]');
  const submit = modal.querySelector('[data-account-submit]');
  const error = modal.querySelector('[data-account-error]');

  const password = passwordInput.value;

  if (!password.trim()) {
    passwordInput.focus();
    return;
  }

  submit.disabled = true;
  submit.textContent = 'جارٍ الدخول...';
  error.textContent = '';

  try {
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        username: selectedAccountUsername,
        password
      })
    });

    if (response.ok) {
      location.reload();
      return;
    }

    if (response.status === 401) {
      error.textContent = 'كلمة المرور غلط';
    } else if (response.status === 429) {
      error.textContent = 'محاولات كتير';
    } else {
      error.textContent = 'تعذر تسجيل الدخول. حاول مرة تانية.';
    }
  } catch (requestError) {
    error.textContent = 'تعذر الاتصال بالخادم. تحقق من الاتصال وحاول تاني.';
  }

  passwordInput.value = '';
  passwordInput.focus();
  submit.disabled = true;
  submit.textContent = 'دخول';
}

function bindAccountMenu() {
  if (accountEventsBound) return;
  accountEventsBound = true;

  document.addEventListener('click', event => {
    const trigger = event.target.closest(
      '#accountSwitch, #accountSwitchMobile'
    );

    if (trigger) {
      event.preventDefault();

      if (accountMenuOpen) {
        closeAccountMenu();
      } else {
        openAccountMenu(trigger);
      }

      return;
    }

    const switchButton = event.target.closest('[data-switch]');

    if (switchButton) {
      openAccountSwitchModal(switchButton.dataset.switch);
      return;
    }

    const accountAction = event.target.closest('[data-account]');

    if (accountAction) {
      const action = accountAction.dataset.account;

      if (action === 'add') {
        closeAccountMenu();
        return;
      }

      if (action === 'logout') {
        closeAccountMenu();
        fetch('/api/logout', {
          method: 'POST',
          credentials: 'same-origin'
        }).catch(() => {}).finally(() => {
          window.location.href = '/login.html';
        });
        return;
      }
    }

    if (
      accountMenuOpen &&
      !event.target.closest('#accountMenu') &&
      !event.target.closest('#accountSwitch') &&
      !event.target.closest('#accountSwitchMobile')
    ) {
      closeAccountMenu();
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;

    if (document.getElementById('accountSwitchModal')) {
      closeAccountModal();
      return;
    }

    if (accountMenuOpen) {
      const trigger = accountTrigger;
      closeAccountMenu();

      if (trigger?.isConnected) trigger.focus();
    }
  });

  window.addEventListener('resize', () => {
    if (accountMenuOpen) closeAccountMenu();
  });
}

let mobileMoreEventsBound = false;
let mobileMoreTrigger = null;

function bindMobileMoreMenu() {
  if (mobileMoreEventsBound) return;
  mobileMoreEventsBound = true;

  function getBackdrop() {
    return document.querySelector('[data-more-backdrop]');
  }

  function close(restoreFocus = true) {
    const backdrop = getBackdrop();

    if (!backdrop || backdrop.hidden) return;

    backdrop.hidden = true;

    document.querySelectorAll('[data-more-toggle]').forEach(button => {
      button.setAttribute('aria-expanded', 'false');
    });

    const trigger = mobileMoreTrigger;
    mobileMoreTrigger = null;

    if (restoreFocus && trigger?.isConnected) {
      trigger.focus();
    }
  }

  function open(trigger) {
    const backdrop = getBackdrop();
    if (!backdrop) return;

    const sheet = backdrop.querySelector('[data-more-sheet]');
    const firstItem = sheet?.querySelector('[data-more-route]');

    if (!sheet || !firstItem) return;

    mobileMoreTrigger = trigger;
    backdrop.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');

    firstItem.focus();
  }

  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-more-toggle]');

    if (trigger) {
      event.preventDefault();

      const backdrop = getBackdrop();

      if (backdrop && !backdrop.hidden) {
        close();
      } else {
        open(trigger);
      }

      return;
    }

    const routeButton = event.target.closest('[data-more-route]');

    if (routeButton) {
      const route = routeButton.dataset.moreRoute;

      close(false);
      navigate(route);
      return;
    }

    const backdrop = getBackdrop();

    if (backdrop && !backdrop.hidden && event.target === backdrop) {
      close();
    }
  });

  document.addEventListener('keydown', event => {
    const backdrop = getBackdrop();

    if (!backdrop || backdrop.hidden) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }

    if (event.key !== 'Tab') return;

    const focusable = [
      ...backdrop.querySelectorAll(
        'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled)'
      )
    ].filter(element => element.offsetParent !== null);

    if (!focusable.length) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
}

function syncShellNav() {
  const shell = document.querySelector('.app-shell');
  if (!shell) return;

  if (accountMenuOpen) closeAccountMenu();
  mobileMoreTrigger = null;

  const active = getCurrentRoute();

  if (isMobileShell()) {
    const rail = document.querySelector('aside.sidebar');
    if (rail) rail.remove();

    if (!document.querySelector('nav.bottom-nav')) {
      shell.insertAdjacentHTML(
        'beforeend',
        mobileNavHtml(active) + mobileMoreSheetHtml()
      );
      bindRouteButtons(shell);
    }
  } else {
    document
      .querySelectorAll('nav.bottom-nav, [data-more-backdrop]')
      .forEach(node => node.remove());

    if (!document.querySelector('aside.sidebar')) {
      shell.insertAdjacentHTML('afterbegin', sidebarHtml(active));
      bindRouteButtons(shell);
    }
  }
}

const shellMq = window.matchMedia(SHELL_MOBILE_MQ);

if (shellMq.addEventListener) {
  shellMq.addEventListener('change', syncShellNav);
} else if (shellMq.addListener) {
  shellMq.addListener(syncShellNav);
}

function renderShell() {
  const active = getCurrentRoute();
  const activeRoute = ROUTES.find(item => item.id === active) || ROUTES[0];

  root.innerHTML = `
    <div class="app-shell">
      ${isMobileShell() ? '' : sidebarHtml(active)}

      <div class="main-area">
        ${topbarHtml(active)}

        <main class="page-container">
          <div class="page-head">
            <h1 class="page-title">${escapeHtml(activeRoute.label)}</h1>
            <p class="page-subtitle" data-page-subtitle hidden></p>
          </div>

          <div class="screen-container" id="screen" aria-live="polite"></div>
        </main>
      </div>
    </div>

    ${isMobileShell() ? mobileNavHtml(active) + mobileMoreSheetHtml() : ''}

    ${accountMenuHtml()}
  `;

  bindRouteButtons(root);

  bindMobileMoreMenu();
  bindAccountMenu();

  document.dispatchEvent(new CustomEvent('misk:shellrender', {
    detail: { route: active }
  }));

  /* اللوجو المرفوع بيتطبق على الشل بعد كل رسم */
  if (window.MiskBranding && typeof window.MiskBranding.apply === 'function') {
    window.MiskBranding.apply(root);
  }

  mountRoute(active);
}

document.addEventListener('misk:branding', () => {
  if (window.MiskBranding && typeof window.MiskBranding.apply === 'function') {
    window.MiskBranding.apply(root);
  }
});

function applyNumberFix() {
  const screen = document.getElementById('screen');
  if (screen) {
    fixNumbers(screen);
    initNumberInputs(screen);

    /* الصفحة اللي بتحط عنوانها بنفسها ما يتكررش عنوان الشل فوقه */
    const shellTitle = root?.querySelector('.page-head .page-title');
    if (shellTitle) {
      shellTitle.hidden = Boolean(screen.querySelector('h1'));
    }
  }
}

function handleRouteChange() {
  loadPageStyles(getCurrentRoute());
  renderShell();
}

/* اسم المحل في الشل بييجي من الإعدادات — طلب واحد عند البدء */
async function loadShellSettings() {
  try {
    const response = await fetch('/api/state', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });

    if (!response.ok) return;

    const state = await response.json();
    shellSettings = state?.settings || {};
  } catch (error) {
    console.error('Misk: failed to load shell settings.', error);
  }
}

async function start() {
  await loadRole();

  let meResponse;

  try {
    meResponse = await fetch('/api/me', {
      method: 'GET',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json'
      }
    });
  } catch (error) {
    console.error('Misk: failed to verify current user.', error);
    return;
  }

  if (!meResponse.ok) {
    if (meResponse.status === 401) {
      location.replace('/login.html');
      return;
    }

    console.error('Misk: current user verification failed.');
    return;
  }

  let meData;

  try {
    meData = await meResponse.json();
  } catch (error) {
    console.error('Misk: invalid current user response.', error);
    return;
  }

  if (!meData.user) {
    location.replace('/login.html');
    return;
  }

  if (meData.user.must_change_password) {
    location.replace('/change-password.html');
    return;
  }

  await loadShellSettings();
  await refreshTopbarState();
  initTheme();
  initRouter();
  loadPageStyles(getCurrentRoute());

  renderShell();
  applyShopIdentity();
  document.documentElement.classList.remove('role-pending');
  bindAccountMenu();
  applyNumberFix();
  loadAccountData();

  new MutationObserver(applyNumberFix).observe(root, {
    childList: true,
    subtree: true
  });

  document.addEventListener('misk:routechange', handleRouteChange);

  document.dispatchEvent(new CustomEvent('misk:ready', {
    detail: {
      route: getCurrentRoute(),
      routes: ROUTES
    }
  }));
}

start();
