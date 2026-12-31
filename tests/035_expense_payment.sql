-- إضافة payment_method و recorded_by لجدول expenses.
--
-- ⚠️ الملف ده one-shot ومش بيتشغل مرتين:
--    wrangler d1 migrations apply بيسجّل الملفات اللي اشتغلت في جدول
--    d1_migrations ومش بيعيد تشغيلها. فـ ALTER TABLE هنا آمن في السياق ده.
--    لو اتشغل يدويًا مرتين، هيرمي "duplicate column name" — ده مقصود،
--    عشان يمنع أي إعادة تشغيل بالغلط. مفيش rebuild ومفيش نسخ بقيم ثابتة
--    عشان الداتا الموجودة (transfer / recorded_by) ما تتلخبطش.
--
--    لو محتاج مسار يتكرر بأمان بدون ALTER: SQLite مفيهوش
--    "ADD COLUMN IF NOT EXISTS"، فالطريق الوحيد هو rebuild، وده مش آمن
--    للداتا هنا (بينسخ قيم افتراضية). فـ ALTER one-shot هو الصح.

ALTER TABLE expenses
  ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'cash'
  CHECK (payment_method IN ('cash', 'transfer'));

ALTER TABLE expenses
  ADD COLUMN recorded_by TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_expenses_payment_method
  ON expenses(payment_method);
