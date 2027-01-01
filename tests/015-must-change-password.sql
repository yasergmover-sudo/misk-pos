-- 014-must-change-password.sql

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
