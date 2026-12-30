-- ترحيل 005: العملاء والبيع الآجل
-- ملاحظات:
--  * كل الأعمدة الجديدة على sales ليها DEFAULT (قاعدة الخطة).
--  * الفواتير القديمة بتتحسب مدفوعة بالكامل ومش بتتحسب آجل.
--  * customer_payments سجل تحصيلات الآجل (كل دفعة صف).

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  balance REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE sales ADD COLUMN customer_id INTEGER;

ALTER TABLE sales ADD COLUMN paid REAL NOT NULL DEFAULT 0;

ALTER TABLE sales ADD COLUMN remaining REAL NOT NULL DEFAULT 0;

-- الفواتير القديمة: مدفوعة بالكامل، مفيش آجل
UPDATE sales SET paid = total, remaining = 0;

CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);

CREATE TABLE IF NOT EXISTS customer_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL,
  sale_id TEXT,
  amount REAL NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL DEFAULT 'cash'
    CHECK (method IN ('cash', 'transfer')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_customer_payments_customer
ON customer_payments(customer_id);

CREATE INDEX IF NOT EXISTS idx_customer_payments_sale
ON customer_payments(sale_id);

CREATE INDEX IF NOT EXISTS idx_customer_payments_date
ON customer_payments(created_at);
