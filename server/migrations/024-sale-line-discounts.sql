-- migrations/024-sale-line-discounts.sql

ALTER TABLE sale_items ADD COLUMN discount_mode TEXT NOT NULL DEFAULT 'amount';
ALTER TABLE sale_items ADD COLUMN discount_value REAL NOT NULL DEFAULT 0;
ALTER TABLE sale_items ADD COLUMN line_discount REAL NOT NULL DEFAULT 0;
ALTER TABLE sale_items ADD COLUMN net_line_total REAL NOT NULL DEFAULT 0;
ALTER TABLE sale_items ADD COLUMN size_ml REAL;

ALTER TABLE sales ADD COLUMN line_discount_total REAL NOT NULL DEFAULT 0;

UPDATE sale_items
SET
  line_discount = 0,
  net_line_total = line_total;

UPDATE sales
SET line_discount_total = 0;
