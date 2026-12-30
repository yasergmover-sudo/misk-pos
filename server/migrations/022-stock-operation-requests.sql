-- migrations/022_stock_operation_requests.sql

CREATE TABLE IF NOT EXISTS stock_operation_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,

  operation TEXT NOT NULL
    CHECK (
      operation IN (
        'stock_in',
        'stock_adjustment',
        'tester'
      )
    ),

  idempotency_key TEXT NOT NULL,
  request_json TEXT NOT NULL,

  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (
      status IN ('pending', 'completed')
    ),

  response_json TEXT,

  created_at TEXT NOT NULL,
  completed_at TEXT,

  UNIQUE (operation, idempotency_key),

  CHECK (
    (status = 'pending' AND response_json IS NULL
      AND completed_at IS NULL)
    OR
    (status = 'completed' AND response_json IS NOT NULL
      AND completed_at IS NOT NULL)
  )
);
