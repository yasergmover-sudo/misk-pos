-- 007-product-status.sql — إيقاف الصنف بدل حذفه
ALTER TABLE products ADD COLUMN active INTEGER NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS idx_products_active ON products(active);
