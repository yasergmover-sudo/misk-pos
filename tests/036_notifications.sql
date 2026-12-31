-- 029 — الإشعارات
-- جدول notifications + فهارس + مفاتيح الإعدادات (10 أنواع).
-- مفيش DROP TABLE ولا إعادة بناء. INSERT OR IGNORE آمن لو اتشغل مرتين.
-- settings.updated_at إجباري، ومفاتيح notif نص عادي '1'/'0' (مش JSON).

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info'
    CHECK (severity IN ('info', 'warn', 'danger')),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  entity_kind TEXT NOT NULL DEFAULT '',
  entity_id TEXT NOT NULL DEFAULT '',
  audience TEXT NOT NULL DEFAULT 'all'
    CHECK (audience IN ('manager', 'all')),
  dedupe_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  read_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_notifications_read_at
  ON notifications(read_at);
CREATE INDEX IF NOT EXISTS idx_notifications_created_at
  ON notifications(created_at);
CREATE INDEX IF NOT EXISTS idx_notifications_type
  ON notifications(type);

INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('notif.low_stock', '1', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.expiring', '1', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.customer_debt', '1', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.shift_long', '1', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.drawer_diff', '1', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.supplier_due', '0', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.big_expense', '0', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.big_return', '0', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.dead_stock', '0', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('notif.backup_stale', '0', strftime('%Y-%m-%dT%H:%M:%fZ','now'));
