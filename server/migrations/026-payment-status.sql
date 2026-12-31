-- 026 — حالة الدفع للفاتورة (مدفوع/جزئي)
-- مسك 2 واقف على 025، فده أول مايغريشن جديد بعدها.
-- ALTER TABLE ADD COLUMN آمن (مفيش إعادة بناء). D1 بيسجّل الملف في d1_migrations
-- ومش بيعيده؛ إعادة تشغيل يدوية بترمي "duplicate column name" ومبتغيّرش أي حاجة.

ALTER TABLE sales ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'paid'
  CHECK (payment_status IN ('paid', 'partial'));
