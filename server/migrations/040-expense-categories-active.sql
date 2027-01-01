-- 040 — تصنيفات المصاريف: تفعيل/تعطيل
-- عمود جديد بـDEFAULT 1، مفيش ALTER على عمود موجود. التصنيفات القديمة كلها شغالة.
ALTER TABLE expense_categories ADD COLUMN active INTEGER NOT NULL DEFAULT 1;
