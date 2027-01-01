-- ترحيل: بيانات دخول المسؤول (اسم مستخدم + كلمة سر)
-- admin / admin — يتنفّذ مرة واحدة على قاعدة موجودة.
INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('admin_username', 'admin', datetime('now')),
  ('admin_password_hash', 'pbkdf2$100000$44Gh6onEw1rAnIOADW0VxQ==$7j7FB56tk3Dn6xeSgefpC87+XVe0fWr2yozfYVq/t0N3hOHK1lWcTUlkcTdrO12Vh0dMFEBdtZX0h2FMK1vbXg==', datetime('now'));

-- شيل أي كلمة سر قديمة مخزّنة بمفتاح تاني
DELETE FROM settings WHERE key IN ('admin_password', 'ADMIN_PASSWORD_HASH', 'password');
