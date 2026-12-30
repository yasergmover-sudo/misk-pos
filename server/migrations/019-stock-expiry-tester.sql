ALTER TABLE products
ADD COLUMN expiry_date TEXT;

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
        'tester'
      )
    ),
  qty REAL NOT NULL,
  unit_cost REAL,
  reference_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expiry_date TEXT,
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
  expiry_date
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
  NULL
FROM stock_movements;

DROP TABLE stock_movements;

ALTER TABLE stock_movements_new
RENAME TO stock_movements;

CREATE INDEX IF NOT EXISTS idx_stock_movements_product
ON stock_movements(product_id, created_at);

CREATE INDEX IF NOT EXISTS idx_stock_movements_reference
ON stock_movements(reference_id);
