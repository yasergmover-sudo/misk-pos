'use strict';

const ICONS = Object.freeze({
  dashboard: 'ledger',
  stock: 'box',
  sale: 'cart',
  expenses: 'money',
  reports: 'chart',
  settings: 'gear',
  users: 'users',
  products: 'bottle'
});

export const ROUTES = Object.freeze([
  { id: 'dashboard', label: 'الدفتر', icon: ICONS.dashboard },
  { id: 'stock', label: 'المخزون', icon: ICONS.stock },
  { id: 'sale', label: 'البيع', icon: ICONS.sale },
  { id: 'expenses', label: 'المصاريف', icon: ICONS.expenses },
  { id: 'reports', label: 'التقارير', icon: ICONS.reports },
  { id: 'settings', label: 'الإعدادات', icon: ICONS.settings },
  { id: 'users', label: 'المستخدمون', icon: ICONS.users },
  { id: 'products', label: 'المنتجات', icon: ICONS.products }
]);

const routeIds = new Set(ROUTES.map(route => route.id));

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
