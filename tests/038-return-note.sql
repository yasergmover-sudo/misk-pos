-- 038 — ملاحظة المرتجع
-- migration إضافية بحتة: عمود جديد nullable مع DEFAULT ''، مفيش ALTER على عمود موجود ومفيش DROP.

ALTER TABLE returns ADD COLUMN note TEXT NOT NULL DEFAULT '';
