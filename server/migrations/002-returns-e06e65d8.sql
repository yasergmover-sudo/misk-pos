-- ترحيل: المرتجعات (returns + return_items) وسماح حركة مخزون من نوع return
-- ينفّذ مرة واحدة، وقابل لإعادة التنفيذ من غير ما يضاعف بيانات.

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
  created_at TEXT NOT NULL,
  FOREIGN KEY (return_id) REFERENCES returns(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_return_items_return
ON return_items(return_id);

CREATE INDEX IF NOT EXISTS idx_return_items_sale_item
ON return_items(sale_item_id);

-- stock_movements كان بيسمح بـ stock_in / sale / adjustment بس.
-- SQLite مش بتعدل CHECK، فبنعيد بناء الجدول بنفس البيانات + النوع الجديد.
CREATE TABLE IF NOT EXISTS stock_movements_v2 (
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

INSERT INTO stock_movements_v2 (
  id, product_id, movement_type, qty,
  unit_cost, reference_id, note, created_at
)
SELECT
  id, product_id, movement_type, qty,
  unit_cost, reference_id, note, created_at
FROM stock_movements;

DROP TABLE stock_movements;

ALTER TABLE stock_movements_v2 RENAME TO stock_movements;
