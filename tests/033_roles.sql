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

-- manager: 13 صلاحية (INSERT منفصل لكل واحدة — D1 بيرفض compound SELECT أكتر من ~5 حدود)
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'sales', 1 FROM roles WHERE name = 'manager';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'returns', 1 FROM roles WHERE name = 'manager';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'line_price', 1 FROM roles WHERE name = 'manager';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'line_discount', 1 FROM roles WHERE name = 'manager';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'blends.manage', 1 FROM roles WHERE name = 'manager';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'stock', 1 FROM roles WHERE name = 'manager';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'stock_cost', 1 FROM roles WHERE name = 'manager';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'suppliers', 1 FROM roles WHERE name = 'manager';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'customers', 1 FROM roles WHERE name = 'manager';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'expenses', 1 FROM roles WHERE name = 'manager';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'reports', 1 FROM roles WHERE name = 'manager';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'users', 1 FROM roles WHERE name = 'manager';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'settings', 1 FROM roles WHERE name = 'manager';

-- cashier: 3 صلاحية (INSERT منفصل لكل واحدة — D1 بيرفض compound SELECT أكتر من ~5 حدود)
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'sales', 1 FROM roles WHERE name = 'cashier';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'returns', 1 FROM roles WHERE name = 'cashier';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'customers', 1 FROM roles WHERE name = 'cashier';

-- warehouse: 2 صلاحية (INSERT منفصل لكل واحدة — D1 بيرفض compound SELECT أكتر من ~5 حدود)
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'stock', 1 FROM roles WHERE name = 'warehouse';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed) SELECT id, 'suppliers', 1 FROM roles WHERE name = 'warehouse';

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
