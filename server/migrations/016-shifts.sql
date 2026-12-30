-- Cash shifts and drawer movements.
-- Monetary values use REAL, matching the existing sales schema.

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
