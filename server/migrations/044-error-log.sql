-- سجل الأخطاء: كل استثناء في الـworker بيتكتب هنا برقم خطأ،
-- والرد بيرجع الرقم ده بس من غير أي تفاصيل من قاعدة البيانات.
CREATE TABLE IF NOT EXISTS error_log (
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

CREATE INDEX IF NOT EXISTS idx_error_log_created_at ON error_log(created_at);
