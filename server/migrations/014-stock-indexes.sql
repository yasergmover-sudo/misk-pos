-- 013-stock-indexes.sql — add missing stock movement indexes.

CREATE INDEX IF NOT EXISTS idx_stock_movements_product
ON stock_movements(product_id, created_at);

CREATE INDEX IF NOT EXISTS idx_stock_movements_reference
ON stock_movements(reference_id);