-- 032 · نسخ ما قبل الاسترجاع
-- جدول منفصل عن audit_log: الـaudit سجل أفعال، وده مخزن بيانات كامل.

CREATE TABLE IF NOT EXISTS backup_snapshots (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  user_name TEXT,
  payload TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_backup_snapshots_at ON backup_snapshots (at DESC);
