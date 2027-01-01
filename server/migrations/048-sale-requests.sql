-- منع تكرار الفاتورة: العميل بيبعت مفتاح مع الطلب، والسيرفر بيسجله مرة واحدة.
-- إعادة إرسال نفس الطلب (شبكة قطعت وأعادت المحاولة) بترجع نفس الفاتورة
-- بدل ما تعمل فاتورة تانية وتخصم المخزون مرتين.
-- نفس المفتاح بجسم مختلف = تعارض صريح (409) مش ثقة في الأول بصمت.
CREATE TABLE IF NOT EXISTS sale_requests (
  key TEXT PRIMARY KEY,
  user_id INTEGER,
  sale_id TEXT NOT NULL,
  body_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sale_requests_created_at ON sale_requests(created_at);
