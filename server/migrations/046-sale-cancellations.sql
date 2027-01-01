-- إلغاء الفاتورة حدث مالي منفصل عن المرتجع: مفيش return_items، المخزون بيرجع
-- في cancelSale نفسه، واللي بيرجع للعميل هو اللي اتدفع فعلًا.
-- الجدول ده سجل مالي للعرض والتقارير — مش مصدر تاني لخصم الدرج:
-- الكاش بيتخصم من الدرج مرة واحدة بس عبر drawer_movements.
CREATE TABLE IF NOT EXISTS sale_cancellations (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  customer_id INTEGER,
  amount REAL NOT NULL CHECK (amount >= 0),
  sale_total REAL NOT NULL DEFAULT 0 CHECK (sale_total >= 0),
  method TEXT NOT NULL CHECK (method IN ('cash', 'transfer')),
  reason TEXT NOT NULL DEFAULT '',
  cancelled_by INTEGER,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sale_cancellations_sale
  ON sale_cancellations(sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_cancellations_created_at
  ON sale_cancellations(created_at);
