-- 041-stock-cost-adjustment.sql
-- إضافة نوع حركة جديد: cost_adjustment
-- بيتسجل لما تكلفة الصنف الافتراضية تتغير من شاشة المنتجات على صنف ليه تاريخ حركات،
-- عشان قيمة المخزون ما تتغيرش أبدًا من غير سطر في السجل.

CREATE TABLE stock_movements_new (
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
        'tester',
        'cost_adjustment'
      )
    ),
  qty REAL NOT NULL,
  unit_cost REAL,
  reference_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expiry_date TEXT,
  user_id INTEGER,
  FOREIGN KEY (product_id)
    REFERENCES products(id)
    ON DELETE RESTRICT
);

INSERT INTO stock_movements_new (
  id,
  product_id,
  movement_type,
  qty,
  unit_cost,
  reference_id,
  note,
  created_at,
  expiry_date,
  user_id
)
SELECT
  id,
  product_id,
  movement_type,
  qty,
  unit_cost,
  reference_id,
  note,
  created_at,
  expiry_date,
  user_id
FROM stock_movements;

DROP TABLE stock_movements;

ALTER TABLE stock_movements_new
RENAME TO stock_movements;

CREATE INDEX IF NOT EXISTS idx_stock_movements_product
ON stock_movements(product_id, created_at);

CREATE INDEX IF NOT EXISTS idx_stock_movements_reference
ON stock_movements(reference_id);
