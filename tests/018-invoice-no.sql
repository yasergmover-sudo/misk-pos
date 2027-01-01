-- ONE-SHOT MIGRATION.
-- SQLite ALTER TABLE ADD COLUMN is not idempotent.
--
-- A sale gets a real invoice number: sequential, stored on the row, never reused.
-- Before this, the number the shop saw was the row's position in a listing, so the
-- same invoice was 003 on one screen and something else on another.

ALTER TABLE sales ADD COLUMN invoice_no INTEGER;

-- Existing rows are numbered in the order they happened.
UPDATE sales
SET invoice_no = (
  SELECT COUNT(*)
  FROM sales s2
  WHERE s2.created_at < sales.created_at
     OR (s2.created_at = sales.created_at AND s2.id <= sales.id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_invoice_no
ON sales(invoice_no);
