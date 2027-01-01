'use strict';

import { isManager, hasPermission } from './role.js';

const ALL_ROUTES = Object.freeze([
  { id: 'dashboard', icon: 'receipt', label: 'لوحة التحكم' },
  { id: 'sale', icon: 'shopping-cart', label: 'البيع' },
  { id: 'stock', icon: 'boxes', label: 'المخزون' },
  { id: 'invoices', icon: 'receipt', label: 'الفواتير والمرتجعات' },
  { id: 'customers', icon: 'users', label: 'العملاء' },
  { id: 'suppliers', icon: 'truck', label: 'الموردون' },
  { id: 'expenses', icon: 'wallet', label: 'المصروفات اليومية' },
  { id: 'reports', icon: 'chart-column', label: 'التقارير' },
  { id: 'settings', icon: 'settings', label: 'الإعدادات' }
]);

export const ROUTES = ALL_ROUTES;

const MANAGER_ONLY_ROUTES = new Set(['suppliers', 'reports']);

/* الصلاحية اللي بتفتح كل صفحة — المدير بيدخل كل حاجة */
const ROUTE_PERMISSIONS = Object.freeze({
  dashboard: [],
  sale: ['sales'],
  stock: ['stock'],
  invoices: ['returns', 'sales'],
  customers: ['customers'],
  suppliers: ['suppliers'],
  expenses: ['expenses'],
  reports: [],
  settings: ['settings']
});

export function canAccessRoute(id) {
  const route = normalizeRoute(id);

  if (isManager()) return true;

  const required = ROUTE_PERMISSIONS[route] || [];

  if (!required.length) return true;

  return required.some(permission => hasPermission(permission));
}

const LEGACY_ROUTES = Object.freeze({
  products: 'stock',
  purchases: 'suppliers',
  returns: 'invoices'
});

const routeIds = new Set(ALL_ROUTES.map(route => route.id));

let currentRoute = 'dashboard';

function normalizeRoute(value) {
  const route = String(value || '').replace(/^#\/?/, '');
  const canonicalRoute = LEGACY_ROUTES[route] || route;

  return routeIds.has(canonicalRoute) ? canonicalRoute : 'dashboard';
}

export function getRoutes() {
  return ALL_ROUTES.filter(route =>
    canAccessRoute(route.id) &&
    (isManager() || !MANAGER_ONLY_ROUTES.has(route.id))
  );
}

export function getCurrentRoute() {
  return currentRoute;
}

export function getRoute(id) {
  const normalized = normalizeRoute(id);
  return ROUTES.find(route => route.id === normalized) || ROUTES[0];
}

export function navigate(id, options = {}) {
  const next = normalizeRoute(id);

  if (next === currentRoute && !options.force) return next;

  currentRoute = next;

  if (!options.fromHistory) {
    const url = new URL(window.location.href);
    url.hash = '/' + next;
    window.history.pushState({ route: next }, '', url);
  }

  document.dispatchEvent(new CustomEvent('misk:routechange', {
    detail: { route: next, previous: options.previous || null }
  }));

  return next;
}

export function initRouter() {
  currentRoute = normalizeRoute(window.location.hash);

  window.addEventListener('popstate', () => {
    const previous = currentRoute;
    const next = normalizeRoute(window.location.hash);

    if (next === currentRoute) return;

    currentRoute = next;

    document.dispatchEvent(new CustomEvent('misk:routechange', {
      detail: { route: next, previous }
    }));
  });

  if (!window.location.hash) {
    const url = new URL(window.location.href);
    url.hash = '/' + currentRoute;
    window.history.replaceState({ route: currentRoute }, '', url);
  }

  return currentRoute;
}
