-- server/migrations/033-roles.sql

CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO roles (name, is_system)
VALUES
  ('manager', 1),
  ('cashier', 0),
  ('warehouse', 0);

CREATE TABLE IF NOT EXISTS role_grants (
  role_id INTEGER NOT NULL REFERENCES roles(id),
  permission TEXT NOT NULL,
  allowed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (role_id, permission)
);

INSERT OR IGNORE INTO role_grants (role_id, permission, allowed)
SELECT r.id, p.permission, p.allowed
FROM role_permissions p
JOIN roles r ON r.name = p.role;

-- Manager: all permissions
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed)
SELECT r.id, p.permission, 1
FROM roles r
CROSS JOIN (
  SELECT 'sales' AS permission
  UNION ALL SELECT 'returns'
  UNION ALL SELECT 'line_price'
  UNION ALL SELECT 'line_discount'
  UNION ALL SELECT 'blends.manage'
  UNION ALL SELECT 'stock'
  UNION ALL SELECT 'stock_cost'
  UNION ALL SELECT 'suppliers'
  UNION ALL SELECT 'customers'
  UNION ALL SELECT 'expenses'
  UNION ALL SELECT 'reports'
  UNION ALL SELECT 'users'
  UNION ALL SELECT 'settings'
) p
WHERE r.name = 'manager';

-- Cashier: sales, returns, customers
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed)
SELECT r.id, p.permission, 1
FROM roles r
CROSS JOIN (
  SELECT 'sales' AS permission
  UNION ALL SELECT 'returns'
  UNION ALL SELECT 'customers'
) p
WHERE r.name = 'cashier';

-- Warehouse: stock, suppliers
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed)
SELECT r.id, p.permission, 1
FROM roles r
CROSS JOIN (
  SELECT 'stock' AS permission
  UNION ALL SELECT 'suppliers'
) p
WHERE r.name = 'warehouse';

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  role_id INTEGER NOT NULL REFERENCES roles(id),
  assigned_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO user_roles (user_id, role_id)
SELECT u.id, r.id
FROM users u
JOIN roles r ON r.name = u.role
WHERE u.role IN (SELECT name FROM roles);

-- Fallback: unknown or NULL legacy roles become cashier
INSERT OR IGNORE INTO user_roles (user_id, role_id)
SELECT u.id, r.id
FROM users u
CROSS JOIN roles r
WHERE r.name = 'cashier'
  AND NOT EXISTS (
    SELECT 1
    FROM user_roles ur
    WHERE ur.user_id = u.id
  );
