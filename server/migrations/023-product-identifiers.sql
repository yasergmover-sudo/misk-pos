-- migrations/023-product-identifiers.sql

ALTER TABLE products ADD COLUMN code TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN barcode TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN manufacturer TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_code_unique
ON products(code)
WHERE code <> '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_barcode_unique
ON products(barcode)
WHERE barcode <> '';

CREATE INDEX IF NOT EXISTS idx_products_manufacturer
ON products(manufacturer)
WHERE manufacturer <> '';
