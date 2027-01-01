# حزمة ٣٠ — منع تكرار الفاتورة عند إعادة المحاولة

## المشكلة
`POST /api/sales` مفيهوش idempotency: نفس الطلب مرتين = فاتورتين، مخزون بيتخصم مرتين، والعميل بيتحاسب مرتين. الواجهة بتمنع الدبل-كليك، لكن إعادة المحاولة على شبكة قطعت مش بتتمنع — ومحل عنده شبكة وحشة.

## الحل
- ميجريشن `048-sale-requests.sql`: جدول `sale_requests (key PK, user_id, sale_id, body_hash, created_at)` + فهرس على `created_at`.
- `createSale` بيقرا المفتاح من `Idempotency-Key` أو `body.client_key` (حتى ٨٠ حرف):
  - مفتاح متسجل بنفس الجسم → **200** بنفس الفاتورة و`duplicate: true`، مفيش أي كتابة جديدة.
  - مفتاح متسجل بجسم مختلف → **409 `idempotency_conflict`** (تعارض صريح، مش ثقة في الأول بصمت).
  - مفتاح جديد → الفاتورة بتتعمل والمفتاح بيتسجل معاها.
- المفتاح بيتولد في الواجهة مرة لكل فاتورة، ويفضل ثابت لو الإرسال أعاد المحاولة، وبيتجدد بعد النجاح.

## الاختبار (t31)
```
before      : stock 50 | sales 0 | movements 0
first  -> 200 ...            | stock 48 | sales 1 | movements 1
repeat -> 200 {"duplicate":true,"sale":{"id":"fe594759…"}} | stock 48 | sales 1 | movements 1
same key, different body -> 409 {"error":"idempotency_conflict"}
different key -> 200 | sales 2
PASS: نفس المفتاح = فاتورة واحدة ومخزون مرة، ونفس المفتاح بجسم مختلف = 409
```
