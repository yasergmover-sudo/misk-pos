-- 008-users.sql — users table, seed manager from settings, link sessions
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'cashier'
    CHECK (role IN ('manager', 'cashier')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_username
ON users(username);

INSERT OR IGNORE INTO users (
  username,
  password_hash,
  role,
  active,
  created_at
)
SELECT
  COALESCE(NULLIF(TRIM(u.value), ''), 'admin'),
  p.value,
  'manager',
  1,
  datetime('now')
FROM settings u
CROSS JOIN settings p
WHERE u.key = 'admin_username'
  AND p.key = 'admin_password_hash'
  AND TRIM(COALESCE(p.value, '')) <> ''
  AND EXISTS (SELECT 1 FROM settings WHERE key = 'admin_username')
  AND EXISTS (SELECT 1 FROM settings WHERE key = 'admin_password_hash');

ALTER TABLE sessions ADD COLUMN user_id INTEGER;
