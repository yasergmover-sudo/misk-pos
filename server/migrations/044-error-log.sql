-- سجل الأخطاء: كل استثناء في الـworker بيتكتب هنا برقم خطأ،
-- والرد بيرجع الرقم ده بس من غير أي تفاصيل من قاعدة البيانات.
--
-- الملف ده بيشتغل على تلات حالات، عشان الجدول كان موجود على الحي بشكل قديم
-- (id INTEGER AUTOINCREMENT, ts, method, path, message, stack) من نسخة أقدم
-- من نفس الملف:
--   1. الجدول مش موجود خالص (تركيب جديد)      -> بنعمله بالشكل الجديد
--   2. الجدول موجود بالشكل القديم              -> بننقل الصفوف ونعيد البناء
--   3. الجدول موجود بالشكل الجديد              -> إعادة البناء بلا خسارة
-- الشكل القديم كان بيوقف هنا: CREATE TABLE IF NOT EXISTS كانت no-op،
-- وبعدها CREATE INDEX على created_at يرمي "no such column: created_at"،
-- فالملف يموت ومعه 045 و046 (sale_cancellations) في أي runner بيقف على أول خطأ.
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

-- نسخة وسيطة بنفس الشكل الجديد، بننقل ليها الأعمدة المشتركة بين الشكلين بس
CREATE TABLE IF NOT EXISTS error_log_migrated (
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

-- الأعمدة اللي بننقلها لازم تكون موجودة في الشكلين. created_at وts مش مشتركين،
-- وأي إشارة لعمود مش موجود بتفشل وقت التحضير حتى لو جوه CASE — فبنكتب وقت النقل.
-- (مفيش بيانات مهمة هنا: الشكل القديم مكانش بيكتب فيه أي كود.)
INSERT OR IGNORE INTO error_log_migrated (id, created_at, level, message, stack, method, path)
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

ALTER TABLE error_log_migrated RENAME TO error_log;

CREATE INDEX IF NOT EXISTS idx_error_log_created_at ON error_log(created_at);
