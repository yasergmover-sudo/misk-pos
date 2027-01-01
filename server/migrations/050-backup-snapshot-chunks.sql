-- 050 · نسخة أمان كاملة قبل الاسترجاع
-- قبل كده النسخة كانت {settings, products} بس، فاسترجاع غلط كان بيضيّع كل
-- الفواتير والعملاء والدفعات من غير رجوع.
--
-- النسخة الكاملة بتتقسم شرائح: حد D1 للصف الواحد ٢,٠٠٠,٠٠٠ بايت، ودامب
-- محل شغال بيعدّي الرقم ده بسهولة، فمفيش صف واحد يقدر يشيل الدامب كله.
-- كل شريحة صف هنا، وmanifest صغير في backup_snapshots بيشاور عليها.

CREATE TABLE IF NOT EXISTS backup_snapshot_chunks (
  snapshot_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  table_name TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_backup_snapshot_chunks_snapshot
  ON backup_snapshot_chunks (snapshot_id, seq);

-- نوع النسخة وحجمها وعدد شرائحها — القراءة من غير ما نقرأ الشرائح نفسها
ALTER TABLE backup_snapshots ADD COLUMN kind TEXT;
ALTER TABLE backup_snapshots ADD COLUMN bytes INTEGER;
ALTER TABLE backup_snapshots ADD COLUMN chunk_count INTEGER;
