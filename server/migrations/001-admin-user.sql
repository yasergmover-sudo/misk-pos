-- ترحيل: بيانات دخول المسؤول (اسم مستخدم + كلمة سر)
-- اسم المستخدم الافتراضي admin. كلمة السر مش موجودة في الريبو: ولّد الهاش
-- بـ node server/hash-password.mjs "كلمة السر" وحطّه مكان REPLACE_WITH_YOUR_OWN_HASH.
INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('admin_username', 'admin', datetime('now')),
  ('admin_password_hash', 'REPLACE_WITH_YOUR_OWN_HASH', datetime('now'));

-- شيل أي كلمة سر قديمة مخزّنة بمفتاح تاني
DELETE FROM settings WHERE key IN ('admin_password', 'ADMIN_PASSWORD_HASH', 'password');
