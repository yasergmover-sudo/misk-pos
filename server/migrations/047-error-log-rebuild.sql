-- 044 عملت CREATE TABLE IF NOT EXISTS، والجدول كان موجود على الحي بشكل قديم
-- (id INTEGER, ts, method, path, message, stack) — فالـ044 كانت no-op والأعمدة
-- الجديدة ما اتضافتش، والإدخال بيفشل بصمت.
-- هنا بنعيد بناء الجدول بالشكل الجديد، وبنسخ الأعمدة المشتركة بس
-- (id, message, stack, method, path) — دي موجودة في الشكلين، فالملف
-- بيشتغل على قاعدة قديمة وعلى قاعدة جديدة زي بعض.
CREATE TABLE IF NOT EXISTS error_log_rebuilt (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'error',
  message TEXT NOT NULL,
  stack TEXT,
  method TEXT,
  path TEXT,
  user_id INTEGER,
  context TEXT
);

INSERT OR IGNORE INTO error_log_rebuilt (id, created_at, level, message, stack, method, path)
SELECT
  CAST(id AS TEXT),
  datetime('now'),
  'error',
  COALESCE(message, ''),
  stack,
  method,
  path
FROM error_log;

DROP TABLE error_log;

ALTER TABLE error_log_rebuilt RENAME TO error_log;

CREATE INDEX IF NOT EXISTS idx_error_log_created_at ON error_log(created_at);
