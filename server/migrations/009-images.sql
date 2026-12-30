-- 009-images.sql — additive only: product description + image columns + image blob table
ALTER TABLE products ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN image_key TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN rev TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS product_images (
  product_id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  bytes BLOB NOT NULL,
  rev TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
