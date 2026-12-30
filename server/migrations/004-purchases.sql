-- ترحيل 004: الموردين والمشتريات + متوسط التكلفة
-- ملاحظات:
--  * كل الأعمدة الجديدة على جداول قديمة ليها DEFAULT (قاعدة الخطة).
--  * stock_movements بيتوسّع ليشمل purchase (return موجود من 002).
--  * مفيش جدول اسمه stock_moves.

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

-- متوسط التكلفة وآخر تكلفة على الأصناف (cost_per_unit بيفضل زي ما هو)
ALTER TABLE products ADD COLUMN avg_cost REAL NOT NULL DEFAULT 0;

ALTER TABLE products ADD COLUMN last_cost REAL NOT NULL DEFAULT 0;

UPDATE products
SET avg_cost = cost_per_unit
WHERE avg_cost = 0 AND cost_per_unit > 0;

UPDATE products
SET last_cost = cost_per_unit
WHERE last_cost = 0 AND cost_per_unit > 0;

-- stock_movements: إضافة النوع purchase (إعادة بناء لأن SQLite مش بتعدل CHECK)
CREATE TABLE IF NOT EXISTS stock_movements_v3 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  movement_type TEXT NOT NULL
    CHECK (movement_type IN ('stock_in', 'sale', 'purchase', 'return', 'adjustment')),
  qty REAL NOT NULL,
  unit_cost REAL,
  reference_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
);

INSERT INTO stock_movements_v3 (
  id, product_id, movement_type, qty,
  unit_cost, reference_id, note, created_at
)
SELECT
  id, product_id, movement_type, qty,
  unit_cost, reference_id, note, created_at
FROM stock_movements;

DROP TABLE stock_movements;

ALTER TABLE stock_movements_v3 RENAME TO stock_movements;
