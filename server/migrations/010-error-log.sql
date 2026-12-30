-- 010-error-log.sql — إضافي: جدول لتسجيل الأخطاء غير المتوقعة في الـWorker
CREATE TABLE IF NOT EXISTS error_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  message TEXT NOT NULL,
  stack TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_error_log_ts
ON error_log(ts);
