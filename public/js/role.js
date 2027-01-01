// public/js/role.js

let currentUser = null;
let roleLoaded = false;
let rolePromise = null;

export function loadRole() {
  if (rolePromise) return rolePromise;

  rolePromise = (async () => {
    try {
      const response = await fetch("/api/me", {
        method: "GET",
        credentials: "same-origin",
        headers: {
          Accept: "application/json"
        }
      });

      if (!response.ok) {
        currentUser = null;
        return null;
      }

      const data = await response.json();

      if (
        !data?.user ||
        typeof data.user.username !== "string" ||
        typeof data.user.role !== "string" ||
        !data.user.role.trim()
      ) {
        currentUser = null;
        return null;
      }

      currentUser = {
        id: data.user.id ?? null,
        username: data.user.username,
        role: data.user.role,
        permissions: Array.isArray(data.user.permissions)
          ? data.user.permissions.filter(permission => typeof permission === 'string')
          : []
      };

      return currentUser;
    } catch {
      currentUser = null;
      return null;
    } finally {
      roleLoaded = true;
    }
  })();

  return rolePromise;
}

export function getRole() {
  return currentUser?.role ?? null;
}

/* الرتب الأساسية بالعربي — أي رتبة مخصصة تظهر باسمها زي ما المستخدم كتبها */
const ROLE_LABELS = {
  manager: 'مدير',
  cashier: 'كاشير',
  warehouse: 'أمين مخزن',
  sales: 'مبيعات',
  accountant: 'محاسب'
};

export function roleLabel(role) {
  const name = String(role || '').trim();

  if (!name) return '';

  return ROLE_LABELS[name.toLowerCase()] || name;
}

export function isManager() {
  return getRole() === "manager";
}

export function hasPermission(name) {
  return currentUser?.permissions?.includes(name) === true;
}

export function getCurrentUser() {
  return currentUser;
}

export function isRoleLoaded() {
  return roleLoaded;
}
