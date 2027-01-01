-- 042-sale-cancel.sql
-- إلغاء فاتورة بيع: عمود الوردية + أعمدة الإلغاء.
-- shift_id بيربط الفاتورة بالوردية اللي اتفتحت وقت البيع (لو كانت مفتوحة).
-- cancelled_at/cancelled_by/cancel_reason بتسجل الإلغاء بدل حذف الفاتورة.

ALTER TABLE sales ADD COLUMN shift_id INTEGER;
ALTER TABLE sales ADD COLUMN cancelled_at TEXT;
ALTER TABLE sales ADD COLUMN cancelled_by INTEGER;
ALTER TABLE sales ADD COLUMN cancel_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_sales_shift ON sales (shift_id);
CREATE INDEX IF NOT EXISTS idx_sales_cancelled ON sales (cancelled_at);
