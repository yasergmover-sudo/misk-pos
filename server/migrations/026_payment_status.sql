-- 026 · payment_status
-- مسك 2 مطبّق عنده 026 بنفس المحتوى (عمود sales.payment_status موجود)،
-- فالـrunner بيتخطاه هناك، وقواعد البيانات الجديدة بتبنيه من الأول.
-- الرقم 026 متعمّد عشان يطابق ترقيم مسك 2 الحقيقي (001–026).

-- 030 — حالة الدفع للفاتورة (مدفوع/جزئي)
-- ALTER TABLE ADD COLUMN آمن، مفيش إعادة بناء.

ALTER TABLE sales ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'paid'
  CHECK (payment_status IN ('paid', 'partial'));
