-- 043-branding.sql
-- لوجو قابل للتغيير من الإعدادات (صف واحد بس، id = 1).
-- bytes = الصورة نفسها، rev = نسخة عشوائية بتتغيّر مع كل رفع عشان الكاش.
-- لو مفيش صف، البرنامج بيرجع اللوجو المدمج.

CREATE TABLE IF NOT EXISTS branding (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  mime TEXT NOT NULL,
  bytes BLOB NOT NULL,
  rev TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
