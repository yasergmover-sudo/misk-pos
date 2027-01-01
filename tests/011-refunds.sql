-- 010-refunds.sql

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