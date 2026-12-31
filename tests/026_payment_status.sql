-- 030 — حالة الدفع للفاتورة (مدفوع/جزئي)
-- ALTER TABLE ADD COLUMN آمن، مفيش إعادة بناء.

ALTER TABLE sales ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'paid'
  CHECK (payment_status IN ('paid', 'partial'));
