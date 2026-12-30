-- schema.sql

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
  pack_unit TEXT NOT NULL DEFAULT '',
  pack_factor REAL NOT NULL DEFAULT 0 CHECK (pack_factor >= 0),
  pack_price REAL NOT NULL DEFAULT 0 CHECK (pack_price >= 0),
  allow_pack_break INTEGER NOT NULL DEFAULT 0
    CHECK (allow_pack_break IN (0, 1)),
  description TEXT NOT NULL DEFAULT '',
  image_key TEXT NOT NULL DEFAULT '',
  rev TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1
    CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- صور المنتجات (البايتات في جدول منفصل، صف المنتج فيه image_key/rev بس)
CREATE TABLE IF NOT EXISTS product_images (
  product_id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  bytes BLOB NOT NULL,
  rev TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_products_kind
ON products(kind);

CREATE INDEX IF NOT EXISTS idx_products_category
ON products(category);

CREATE INDEX IF NOT EXISTS idx_products_name
ON products(name);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires
ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS sales (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  total REAL NOT NULL DEFAULT 0,
  subtotal REAL NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  profit REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  override INTEGER NOT NULL DEFAULT 0
    CHECK (override IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_sales_created_at
ON sales(created_at);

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
  oils TEXT NOT NULL DEFAULT '[]',
  bottle_id INTEGER,
  bag_qty REAL NOT NULL DEFAULT 0,
  bag_id INTEGER,
  alcohol_g REAL NOT NULL DEFAULT 0,
  alcohol_id INTEGER,
  unit_kind TEXT NOT NULL DEFAULT 'base'
    CHECK (unit_kind IN ('base', 'pack')),
  factor REAL NOT NULL DEFAULT 1 CHECK (factor > 0),
  base_qty REAL NOT NULL DEFAULT 0 CHECK (base_qty >= 0),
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
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_expenses_created_at
ON expenses(created_at);

CREATE INDEX IF NOT EXISTS idx_expenses_category
ON expenses(category);

CREATE TABLE IF NOT EXISTS expense_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  movement_type TEXT NOT NULL
    CHECK (movement_type IN ('stock_in', 'sale', 'adjustment', 'return')),
  qty REAL NOT NULL,
  unit_cost REAL,
  reference_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_product
ON stock_movements(product_id, created_at);

CREATE INDEX IF NOT EXISTS idx_stock_movements_reference
ON stock_movements(reference_id);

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

-- بيانات دخول المسؤول: الاسم admin وكلمة السر هاش تولّده بنفسك
-- بـ node server/hash-password.mjs "كلمة السر" وتحطّه مكان REPLACE_WITH_YOUR_OWN_HASH
-- (الاسم والهاش الاتنين مطلوبين في /api/login)
INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('admin_username', 'admin', datetime('now')),
  ('admin_password_hash', 'REPLACE_WITH_YOUR_OWN_HASH', datetime('now'));

CREATE TABLE IF NOT EXISTS returns (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL,
  total REAL NOT NULL DEFAULT 0 CHECK (total >= 0),
  cost REAL NOT NULL DEFAULT 0 CHECK (cost >= 0),
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'posted'
    CHECK (status IN ('posted', 'canceled')),
  created_at TEXT NOT NULL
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
  unit_kind TEXT NOT NULL DEFAULT 'base',
  factor REAL NOT NULL DEFAULT 1,
  base_qty REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (return_id) REFERENCES returns(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_return_items_return
ON return_items(return_id);

CREATE INDEX IF NOT EXISTS idx_return_items_sale_item
ON return_items(sale_item_id);
