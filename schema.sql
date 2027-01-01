-- Consolidated schema: base schema + migrations 001–012.
-- Fresh installs must change the admin password from the app after first login.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL
    CHECK (kind IN ('oil', 'bottle', 'supply', 'resale')),
  unit TEXT NOT NULL DEFAULT '',
  stock_qty REAL NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  cost_per_unit REAL NOT NULL DEFAULT 0 CHECK (cost_per_unit >= 0),
  sale_price REAL NOT NULL DEFAULT 0 CHECK (sale_price >= 0),
  size_ml REAL,
  category TEXT NOT NULL DEFAULT '',
  min_qty REAL NOT NULL DEFAULT 0 CHECK (min_qty >= 0),
  code TEXT NOT NULL DEFAULT '',
  barcode TEXT NOT NULL DEFAULT '',
  manufacturer TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  avg_cost REAL NOT NULL DEFAULT 0,
  last_cost REAL NOT NULL DEFAULT 0,
  pack_unit TEXT NOT NULL DEFAULT '',
  pack_factor REAL NOT NULL DEFAULT 0,
  pack_price REAL NOT NULL DEFAULT 0,
  allow_pack_break INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  expiry_date TEXT,
  description TEXT NOT NULL DEFAULT '',
  image_key TEXT NOT NULL DEFAULT '',
  rev TEXT NOT NULL DEFAULT '',
  wholesale_price REAL DEFAULT NULL CHECK (wholesale_price IS NULL OR wholesale_price >= 0)
);

CREATE INDEX IF NOT EXISTS idx_products_kind
ON products(kind);

CREATE INDEX IF NOT EXISTS idx_products_category
ON products(category);

CREATE INDEX IF NOT EXISTS idx_products_name
ON products(name);

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_code_unique
ON products(code)
WHERE code <> '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_barcode_unique
ON products(barcode)
WHERE barcode <> '';

CREATE INDEX IF NOT EXISTS idx_products_manufacturer
ON products(manufacturer)
WHERE manufacturer <> '';

CREATE INDEX IF NOT EXISTS idx_products_active
ON products(active);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_id INTEGER
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires
ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opened_by_user_id INTEGER NOT NULL,
  opening_float REAL NOT NULL DEFAULT 0
    CHECK (opening_float >= 0),
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  counted_cash REAL,
  expected_cash REAL,
  difference REAL,
  close_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'closed')),

  CHECK (
    (
      status = 'open'
      AND closed_at IS NULL
      AND counted_cash IS NULL
      AND expected_cash IS NULL
      AND difference IS NULL
    )
    OR
    (
      status = 'closed'
      AND closed_at IS NOT NULL
      AND counted_cash IS NOT NULL
      AND expected_cash IS NOT NULL
      AND difference IS NOT NULL
      AND difference = counted_cash - expected_cash
      AND (
        difference = 0
        OR length(trim(close_note)) > 0
      )
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_shifts_status
ON shifts(status);

CREATE INDEX IF NOT EXISTS idx_shifts_opened_at
ON shifts(opened_at);

CREATE TABLE IF NOT EXISTS drawer_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shift_id INTEGER NOT NULL,
  kind TEXT NOT NULL
    CHECK (
      kind IN (
        'cash_in',
        'cash_out',
        'petty_expense',
        'sale',
        'refund'
      )
    ),
  amount REAL NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL DEFAULT '',
  reference TEXT,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,

  FOREIGN KEY (shift_id)
    REFERENCES shifts(id)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_drawer_movements_shift
ON drawer_movements(shift_id, created_at);

CREATE INDEX IF NOT EXISTS idx_drawer_movements_reference
ON drawer_movements(reference);

CREATE INDEX IF NOT EXISTS idx_drawer_movements_user
ON drawer_movements(user_id);

CREATE TABLE IF NOT EXISTS sales (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  total REAL NOT NULL DEFAULT 0,
  subtotal REAL NOT NULL DEFAULT 0,
  line_discount_total REAL NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  profit REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  override INTEGER NOT NULL DEFAULT 0
    CHECK (override IN (0, 1)),
  customer_id INTEGER,
  paid REAL NOT NULL DEFAULT 0,
  remaining REAL NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'cash'
    CHECK (payment_method IN ('cash', 'card')),
  payment_status TEXT NOT NULL DEFAULT 'paid'
    CHECK (payment_status IN ('paid', 'partial')),
  invoice_type TEXT NOT NULL DEFAULT 'sale'
    CHECK (invoice_type IN ('sale', 'return')),
  invoice_no INTEGER
);

CREATE INDEX IF NOT EXISTS idx_sales_created_at
ON sales(created_at);

CREATE INDEX IF NOT EXISTS idx_sales_customer
ON sales(customer_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_invoice_no
ON sales(invoice_no);

CREATE TABLE IF NOT EXISTS sale_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id TEXT NOT NULL,
  product_id INTEGER,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  qty REAL NOT NULL CHECK (qty > 0),
  price REAL NOT NULL CHECK (price >= 0),
  cost REAL NOT NULL DEFAULT 0 CHECK (cost >= 0),
  line_total REAL NOT NULL DEFAULT 0,
  discount_mode TEXT NOT NULL DEFAULT 'amount',
  discount_value REAL NOT NULL DEFAULT 0,
  line_discount REAL NOT NULL DEFAULT 0,
  net_line_total REAL NOT NULL DEFAULT 0,
  size_ml REAL,
  oils TEXT NOT NULL DEFAULT '[]',
  bottle_id INTEGER,
  bag_qty REAL NOT NULL DEFAULT 0,
  bag_id INTEGER,
  alcohol_g REAL NOT NULL DEFAULT 0,
  alcohol_id INTEGER,
  unit_kind TEXT NOT NULL DEFAULT 'base',
  factor REAL NOT NULL DEFAULT 1,
  base_qty REAL NOT NULL DEFAULT 0,
  tax_rate REAL NOT NULL DEFAULT 0
    CHECK (tax_rate >= 0),
  tax_amount REAL NOT NULL DEFAULT 0
    CHECK (tax_amount >= 0),
  FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL,
  FOREIGN KEY (bottle_id) REFERENCES products(id) ON DELETE SET NULL,
  FOREIGN KEY (bag_id) REFERENCES products(id) ON DELETE SET NULL,
  FOREIGN KEY (alcohol_id) REFERENCES products(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_sale_items_sale
ON sale_items(sale_id);

CREATE INDEX IF NOT EXISTS idx_sale_items_product
ON sale_items(product_id);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  note TEXT NOT NULL DEFAULT '',
  payment_method TEXT NOT NULL DEFAULT 'cash'
    CHECK (payment_method IN ('cash', 'transfer')),
  recorded_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_expenses_created_at
ON expenses(created_at);

CREATE INDEX IF NOT EXISTS idx_expenses_category
ON expenses(category);

CREATE INDEX IF NOT EXISTS idx_expenses_payment_method
ON expenses(payment_method);

CREATE TABLE IF NOT EXISTS expense_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  movement_type TEXT NOT NULL
    CHECK (
      movement_type IN (
        'stock_in',
        'sale',
        'purchase',
        'return',
        'adjustment',
        'tester'
      )
    ),
  qty REAL NOT NULL,
  unit_cost REAL,
  reference_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expiry_date TEXT,
  user_id INTEGER,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_product
ON stock_movements(product_id, created_at);

CREATE INDEX IF NOT EXISTS idx_stock_movements_reference
ON stock_movements(reference_id);

CREATE TABLE IF NOT EXISTS returns (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL,
  total REAL NOT NULL DEFAULT 0 CHECK (total >= 0),
  cost REAL NOT NULL DEFAULT 0 CHECK (cost >= 0),
  reason TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'posted'
    CHECK (status IN ('posted', 'canceled')),
  created_at TEXT NOT NULL,
  customer_id INTEGER
);

CREATE INDEX IF NOT EXISTS idx_returns_sale
ON returns(sale_id);

CREATE INDEX IF NOT EXISTS idx_returns_created_at
ON returns(created_at);

CREATE TABLE IF NOT EXISTS return_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_id TEXT NOT NULL,
  sale_item_id INTEGER NOT NULL,
  product_id INTEGER,
  type TEXT NOT NULL DEFAULT 'item',
  name TEXT NOT NULL DEFAULT '',
  qty REAL NOT NULL CHECK (qty > 0),
  price REAL NOT NULL DEFAULT 0 CHECK (price >= 0),
  cost REAL NOT NULL DEFAULT 0 CHECK (cost >= 0),
  restocked INTEGER NOT NULL DEFAULT 1
    CHECK (restocked IN (0, 1)),
  created_at TEXT NOT NULL,
  unit_kind TEXT NOT NULL DEFAULT 'base',
  factor REAL NOT NULL DEFAULT 1,
  base_qty REAL NOT NULL DEFAULT 0,
  FOREIGN KEY (return_id) REFERENCES returns(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_return_items_return
ON return_items(return_id);

CREATE INDEX IF NOT EXISTS idx_return_items_sale_item
ON return_items(sale_item_id);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL DEFAULT '',
  supplier_id INTEGER,
  purchase_date TEXT NOT NULL,
  subtotal REAL NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount REAL NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total REAL NOT NULL DEFAULT 0 CHECK (total >= 0),
  paid REAL NOT NULL DEFAULT 0 CHECK (paid >= 0),
  remaining REAL NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'cash'
    CHECK (payment_method IN ('cash', 'credit', 'transfer')),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'partial', 'received', 'canceled')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_purchases_supplier
ON purchases(supplier_id);

CREATE INDEX IF NOT EXISTS idx_purchases_date
ON purchases(purchase_date);

CREATE TABLE IF NOT EXISTS purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  qty REAL NOT NULL CHECK (qty > 0),
  received_qty REAL NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  unit_cost REAL NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  line_total REAL NOT NULL DEFAULT 0 CHECK (line_total >= 0),
  FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase
ON purchase_items(purchase_id);

CREATE INDEX IF NOT EXISTS idx_purchase_items_product
ON purchase_items(product_id);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  balance REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customer_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL,
  sale_id TEXT,
  amount REAL NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL DEFAULT 'cash'
    CHECK (method IN ('cash', 'transfer')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_customer_payments_customer
ON customer_payments(customer_id);

CREATE INDEX IF NOT EXISTS idx_customer_payments_sale
ON customer_payments(sale_id);

CREATE INDEX IF NOT EXISTS idx_customer_payments_date
ON customer_payments(created_at);

CREATE TABLE IF NOT EXISTS product_images (
  product_id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  bytes BLOB NOT NULL,
  rev TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'cashier'
    CHECK (role IN ('manager', 'cashier')),
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0
    CHECK (must_change_password IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_username
ON users(username);

CREATE TABLE IF NOT EXISTS refunds (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL,
  return_id TEXT NOT NULL,
  customer_id INTEGER,
  amount REAL NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL DEFAULT 'cash'
    CHECK (method IN ('cash', 'transfer')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_refunds_sale_id
ON refunds(sale_id);

CREATE INDEX IF NOT EXISTS idx_refunds_return_id
ON refunds(return_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_attempts_username_ip_created_at
ON login_attempts (username, ip, created_at);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL,
  target TEXT NOT NULL,
  approved_by INTEGER,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_approvals_token
ON approvals(token);

CREATE INDEX IF NOT EXISTS idx_approvals_purpose_target
ON approvals(purpose, target);

CREATE TRIGGER IF NOT EXISTS products_stock_nonnegative_insert
BEFORE INSERT ON products
WHEN NEW.stock_qty < 0
BEGIN
  SELECT RAISE(ABORT, 'negative_stock');
END;

CREATE TRIGGER IF NOT EXISTS products_stock_nonnegative_update
BEFORE UPDATE OF stock_qty ON products
WHEN NEW.stock_qty < 0
BEGIN
  SELECT RAISE(ABORT, 'negative_stock');
END;

INSERT OR IGNORE INTO expense_categories (name) VALUES
  ('إيجار'),
  ('كهرباء ومياه'),
  ('مرتبات'),
  ('نقل'),
  ('صيانة'),
  ('أخرى');

INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('admin_username', 'admin', datetime('now')),
  ('admin_password_hash', 'REPLACE_WITH_YOUR_OWN_HASH', datetime('now'));

DELETE FROM settings
WHERE key IN ('admin_password', 'ADMIN_PASSWORD_HASH', 'password');

INSERT OR IGNORE INTO users (
  username,
  password_hash,
  role,
  active,
  must_change_password,
  created_at
)
SELECT
  COALESCE(NULLIF(TRIM(u.value), ''), 'admin'),
  p.value,
  'manager',
  1,
  1,
  datetime('now')
FROM settings u
CROSS JOIN settings p
WHERE u.key = 'admin_username'
  AND p.key = 'admin_password_hash'
  AND TRIM(COALESCE(p.value, '')) <> ''
  AND EXISTS (
    SELECT 1
    FROM settings
    WHERE key = 'admin_username'
  )
  AND EXISTS (
    SELECT 1
    FROM settings
    WHERE key = 'admin_password_hash'
  );

-- 021: تصنيفات المخزون (سجل أسماء مستقل عن نص المنتج، بدون مفتاح أجنبي)
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
    CHECK (length(trim(name)) BETWEEN 1 AND 80),
  created_at TEXT NOT NULL
);

-- 022: سجل عمليات المخزون لمفاتيح idempotency
CREATE TABLE IF NOT EXISTS stock_operation_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operation TEXT NOT NULL
    CHECK (operation IN ('stock_in', 'stock_adjustment', 'tester')),
  idempotency_key TEXT NOT NULL,
  request_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed')),
  response_json TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE (operation, idempotency_key),
  CHECK (
    (status = 'pending' AND response_json IS NULL AND completed_at IS NULL)
    OR
    (status = 'completed' AND response_json IS NOT NULL AND completed_at IS NOT NULL)
  )
);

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
CREATE INDEX IF NOT EXISTS idx_customer_blends_customer_id ON customer_blends(customer_id);
CREATE TABLE IF NOT EXISTS role_permissions (
  role TEXT NOT NULL,
  permission TEXT NOT NULL,
  allowed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (role, permission)
);
INSERT OR IGNORE INTO role_permissions (role, permission, allowed) VALUES ('manager', 'blends.manage', 1);
INSERT OR IGNORE INTO role_permissions (role, permission, allowed) VALUES ('cashier', 'blends.manage', 0);

CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO roles (name, is_system) VALUES ('manager', 1), ('cashier', 0), ('warehouse', 0);
CREATE TABLE IF NOT EXISTS role_grants (
  role_id INTEGER NOT NULL REFERENCES roles(id),
  permission TEXT NOT NULL,
  allowed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (role_id, permission)
);
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed)
SELECT r.id, p.permission, 1 FROM roles r CROSS JOIN (
  SELECT 'sales' AS permission UNION ALL SELECT 'returns' UNION ALL SELECT 'line_price'
  UNION ALL SELECT 'line_discount' UNION ALL SELECT 'blends.manage' UNION ALL SELECT 'stock'
  UNION ALL SELECT 'stock_cost' UNION ALL SELECT 'suppliers' UNION ALL SELECT 'customers'
  UNION ALL SELECT 'expenses' UNION ALL SELECT 'reports' UNION ALL SELECT 'users' UNION ALL SELECT 'settings'
) p WHERE r.name = 'manager';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed)
SELECT r.id, p.permission, 1 FROM roles r CROSS JOIN (
  SELECT 'sales' AS permission UNION ALL SELECT 'returns' UNION ALL SELECT 'customers'
) p WHERE r.name = 'cashier';
INSERT OR IGNORE INTO role_grants (role_id, permission, allowed)
SELECT r.id, p.permission, 1 FROM roles r CROSS JOIN (
  SELECT 'stock' AS permission UNION ALL SELECT 'suppliers'
) p WHERE r.name = 'warehouse';
CREATE TABLE IF NOT EXISTS user_roles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  role_id INTEGER NOT NULL REFERENCES roles(id),
  assigned_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS supplier_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id INTEGER NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL DEFAULT 'cash'
    CHECK (method IN ('cash', 'transfer')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier ON supplier_payments (supplier_id, created_at);

-- 029 — الإشعارات
-- جدول notifications + فهارس + مفاتيح الإعدادات (10 أنواع).
-- مفيش DROP TABLE ولا إعادة بناء. INSERT OR IGNORE آمن لو اتشغل مرتين.
-- settings.updated_at إجباري، ومفاتيح notif نص عادي '1'/'0' (مش JSON).

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info'
    CHECK (severity IN ('info', 'warn', 'danger')),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  entity_kind TEXT NOT NULL DEFAULT '',
  entity_id TEXT NOT NULL DEFAULT '',
  audience TEXT NOT NULL DEFAULT 'all'
    CHECK (audience IN ('manager', 'all')),
  dedupe_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  read_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_notifications_read_at
  ON notifications(read_at);
CREATE INDEX IF NOT EXISTS idx_notifications_created_at
  ON notifications(created_at);
CREATE INDEX IF NOT EXISTS idx_notifications_type
  ON notifications(type);

INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('notif.low_stock', '1', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.expiring', '1', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.customer_debt', '1', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.shift_long', '1', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.drawer_diff', '1', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.supplier_due', '0', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.big_expense', '0', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.big_return', '0', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.dead_stock', '0', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.backup_stale', '0', strftime('%Y-%m-%dT%H:%M:%fZ','now'));
