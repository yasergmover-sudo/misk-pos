-- 006-units.sql — بيع بوحدات متعددة (قطعة / علبة-دستة)
-- كل الكميات في stock_qty بالوحدة الأساسية. sale_items.qty بوحدة البيع، وbase_qty بالوحدة الأساسية.

ALTER TABLE products ADD COLUMN pack_unit TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN pack_factor REAL NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN pack_price REAL NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN allow_pack_break INTEGER NOT NULL DEFAULT 0;

ALTER TABLE sale_items ADD COLUMN unit_kind TEXT NOT NULL DEFAULT 'base';
ALTER TABLE sale_items ADD COLUMN factor REAL NOT NULL DEFAULT 1;
ALTER TABLE sale_items ADD COLUMN base_qty REAL NOT NULL DEFAULT 0;

UPDATE sale_items SET base_qty = qty WHERE base_qty = 0;

ALTER TABLE return_items ADD COLUMN unit_kind TEXT NOT NULL DEFAULT 'base';
ALTER TABLE return_items ADD COLUMN factor REAL NOT NULL DEFAULT 1;
ALTER TABLE return_items ADD COLUMN base_qty REAL NOT NULL DEFAULT 0;

UPDATE return_items SET base_qty = qty WHERE base_qty = 0;
