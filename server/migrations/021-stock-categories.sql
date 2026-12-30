-- migrations/021-stock-categories.sql

CREATE TABLE categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
    CHECK (length(trim(name)) BETWEEN 1 AND 80),
  created_at TEXT NOT NULL
);

UPDATE products
SET category = trim(category)
WHERE category IS NOT NULL
  AND category <> trim(category);

INSERT OR IGNORE INTO categories (name, created_at)
SELECT DISTINCT
  trim(category),
  CURRENT_TIMESTAMP
FROM products
WHERE category IS NOT NULL
  AND trim(category) <> '';
