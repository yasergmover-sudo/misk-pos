-- ترحيل: بيانات دخول المسؤول (اسم مستخدم + كلمة سر)
-- admin / admin — يتنفّذ مرة واحدة على قاعدة موجودة.
INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('admin_username', 'admin', datetime('now')),
  ('admin_password_hash', 'REPLACE_WITH_YOUR_OWN_HASH', datetime('now'));

-- شيل أي كلمة سر قديمة مخزّنة بمفتاح تاني
DELETE FROM settings WHERE key IN ('admin_password', 'ADMIN_PASSWORD_HASH', 'password');
