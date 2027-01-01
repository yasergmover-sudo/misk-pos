-- ضمان إن stock_movements بيسمح بـcost_adjustment على أي قاعدة.
-- 041 عملت ده، بس قاعدة مبنية من schema.sql (التركيب الجديد) ما بتمرّش على 041،
-- و002 التاريخية بتعيد بناء الجدول بشكل أقدم. الملف ده بيعيد البناء بالشكل
-- الكامل وينسخ كل الأعمدة الموجودة، فبيشتغل على القاعدتين.
CREATE TABLE IF NOT EXISTS stock_movements_v3 (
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

INSERT INTO stock_movements_v3 (
  id, product_id, movement_type, qty, unit_cost,
  reference_id, note, created_at, expiry_date, user_id
)
SELECT
  id, product_id, movement_type, qty, unit_cost,
  reference_id, note, created_at, expiry_date, user_id
FROM stock_movements;

DROP TABLE stock_movements;

ALTER TABLE stock_movements_v3 RENAME TO stock_movements;

CREATE INDEX IF NOT EXISTS idx_stock_movements_product
ON stock_movements(product_id, created_at);

CREATE INDEX IF NOT EXISTS idx_stock_movements_reference
ON stock_movements(reference_id);
