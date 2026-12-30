-- 015-must-change-password.sql
--
-- ملاحظة مهمة: ALTER TABLE ADD COLUMN في SQLite عملية تُنفَّذ مرة واحدة بس.
-- إعادة تشغيل الملف على قاعدة فيها العمود بتفشل بـ duplicate column name،
-- وده مش خطأ في الملف. D1 بيسجّل الترحيلات المنفَّذة بالاسم في d1_migrations
-- فالمسار الرسمي مش بيعيدها. اللي بيعيدها هو التشغيل اليدوي على نسخة عندها
-- نفس التغيير — في الحالة دي تخطّى الملف، مش تعدّله.
ALTER TABLE users
ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;

UPDATE users
SET must_change_password = 1
WHERE active = 1
  AND password_hash = (
    SELECT value
    FROM settings
    WHERE key = 'admin_password_hash'
  );
