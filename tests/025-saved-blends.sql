-- server/migrations/025-saved-blends.sql

CREATE TABLE IF NOT EXISTS customer_blends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  name TEXT NOT NULL,
  bottle_id INTEGER,
  oils TEXT NOT NULL DEFAULT '[]',
  alcohol_id INTEGER,
  alcohol_g REAL NOT NULL DEFAULT 0,
  bag_id INTEGER,
  bag_qty REAL NOT NULL DEFAULT 0,
  sale_price REAL NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_customer_blends_customer_id
ON customer_blends(customer_id);

CREATE TABLE IF NOT EXISTS role_permissions (
  role TEXT NOT NULL,
  permission TEXT NOT NULL,
  allowed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (role, permission)
);

INSERT OR IGNORE INTO role_permissions (role, permission, allowed)
VALUES
  ('manager', 'blends.manage', 1),
  ('cashier', 'blends.manage', 0);
