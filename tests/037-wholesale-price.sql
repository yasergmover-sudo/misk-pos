-- 037 — سعر الجملة للصنف (سعر القطعة الواحدة لعميل الجملة، مش سعر العبوة)
-- migration إضافية بحتة: عمود جديد nullable مع DEFAULT NULL، مفيش ALTER على عمود موجود ومفيش DROP.
-- one-shot: wrangler D1 migrations apply بيسجّل الملف ومش بيعيده.

ALTER TABLE products ADD COLUMN wholesale_price REAL DEFAULT NULL
  CHECK (wholesale_price IS NULL OR wholesale_price >= 0);
