# عيوب معروفة (Known defects)

سجل للعيوب المعروفة اللي لسه ما اتصلحتش، عشان ما تضيعش.

## 1) `schema.sql` ناقص — التنصيب الجديد من الـREADME بيطلع تطبيق واقف

**الحالة:** مفتوح. متسجل 2026-12-31.

**الأعراض:**
- قاعدة مبنية من `schema.sql` لوحده: `/api/me` بيرجع 500 (`no such table: roles`) والتطبيق بيفضل واقف على «جاري التحميل».
- `npx wrangler d1 migrations apply` فوق `schema.sql` بيفشل عند `003-returns-customer` بـ`duplicate column name: customer_id`.

**السبب:** `schema.sql` اتولد قبل الترحيلات 031–038. فيه 24 جدول بس، وناقصه `roles` · `user_roles` · `role_grants` · `audit_log` · `backup_snapshots` · `supplier_payments` · `notifications`. وفي نفس الوقت فيه أعمدة ترحيلات قديمة بالفعل (019 expiry_date · 024 discount_mode · 026 payment_status · 037 wholesale_price · 038 note)، عشان كده `migrations apply` بيتعارض معاه.

**اللي بيشتغل دلوقتي:** `schema.sql` ثم `d1 execute --file` للترحيلات 031 · 032 · 033 · 034 · 035 · 036 (كلهم بينضافوا من غير أخطاء)، وبعدها التطبيق بيقوم. لكن دي وصفة هشة ومش مكتوبة في الـREADME.

**الإصلاح المقترح:** إعادة توليد `schema.sql` من قاعدة مسك 2 الحالية بحيث يبقى السكيمة الكاملة فعلاً، وتحديث فقرة «تشغيل محلي» في الـREADME، والتحقق على قاعدة فاضية من الأول.
