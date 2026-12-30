-- ONE-SHOT MIGRATION.
-- SQLite ALTER TABLE ADD COLUMN is not idempotent.
-- Execute this migration exactly once.
--
-- Existing sales receive the historical defaults:
-- payment_method = cash
-- invoice_type = sale
--
-- Existing sale_items receive zero tax values because the
-- historical VAT rate and charged tax cannot be established
-- from the existing schema. Never reconstruct them at read time.

ALTER TABLE sales
ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'cash'
CHECK (payment_method IN ('cash', 'card'));

ALTER TABLE sales
ADD COLUMN invoice_type TEXT NOT NULL DEFAULT 'sale'
CHECK (invoice_type IN ('sale', 'return'));

ALTER TABLE sale_items
ADD COLUMN tax_rate REAL NOT NULL DEFAULT 0
CHECK (tax_rate >= 0);

ALTER TABLE sale_items
ADD COLUMN tax_amount REAL NOT NULL DEFAULT 0
CHECK (tax_amount >= 0);
