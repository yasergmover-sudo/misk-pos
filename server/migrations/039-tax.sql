-- 039 — الضريبة على الفاتورة والمرتجع
-- migration إضافية بحتة: أعمدة جديدة بـDEFAULT 0، مفيش ALTER على عمود موجود ومفيش DROP.
-- الفواتير والمرتجعات القديمة بتتقرأ كأن ضريبتها صفر (tax_rate = 0, tax_amount = 0).

ALTER TABLE sales ADD COLUMN tax_rate REAL NOT NULL DEFAULT 0
  CHECK (tax_rate >= 0 AND tax_rate <= 100);

ALTER TABLE sales ADD COLUMN tax_amount REAL NOT NULL DEFAULT 0
  CHECK (tax_amount >= 0);

ALTER TABLE returns ADD COLUMN tax_rate REAL NOT NULL DEFAULT 0
  CHECK (tax_rate >= 0 AND tax_rate <= 100);

ALTER TABLE returns ADD COLUMN tax_amount REAL NOT NULL DEFAULT 0
  CHECK (tax_amount >= 0);
