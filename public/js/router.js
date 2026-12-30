'use strict';

import { isManager } from './role.js';

const ALL_ROUTES = Object.freeze([
  { id: 'dashboard', icon: 'receipt', label: 'الدفتر' },
  { id: 'stock', icon: 'boxes', label: 'المخزون' },
  { id: 'sale', icon: 'shopping-cart', label: 'البيع' },
  { id: 'returns', icon: 'rotate-ccw', label: 'المرتجعات' },
  { id: 'purchases', icon: 'truck', label: 'المشتريات' },
  { id: 'customers', icon: 'users', label: 'العملاء' },
  { id: 'expenses', icon: 'wallet', label: 'المصاريف' },
  { id: 'reports', icon: 'chart-column', label: 'التقارير' },
  { id: 'settings', icon: 'settings', label: 'الإعدادات' },
  { id: 'products', icon: 'package', label: 'المنتجات' }
]);

export const ROUTES = ALL_ROUTES;

export function getRoutes() {
  return ALL_ROUTES.filter(route =>
    isManager() ||
    !['purchases', 'reports'].includes(route.id)
  );
}

const routeIds = new Set(ALL_ROUTES.map(route => route.id));

let currentRoute = 'dashboard';

function normalizeRoute(value) {
  const route = String(value || '').replace(/^#\/?/, '');
  return routeIds.has(route) ? route : 'dashboard';
}

export function getCurrentRoute() {
  return currentRoute;
}

export function getRoute(id) {
  return ROUTES.find(route => route.id === id) || ROUTES[0];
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
