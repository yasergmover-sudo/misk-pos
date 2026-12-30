# مسك للعطور — نظام إدارة المخزون والمبيعات

تطبيق ويب كامل لمحل عطور: بيع، مخزون، مشتريات، مرتجعات، عملاء، موردين، مصروفات وتقارير. الواجهة عربي بالكامل من اليمين للشمال وبالأرقام العربية-الهندية.

## المكوّنات

| الجزء | الملف |
| --- | --- |
| الـAPI + منطق الخادم | `server/worker.js` (Cloudflare Worker) |
| قاعدة البيانات | Cloudflare D1 (SQLite) |
| الواجهة | `public/` — HTML + JS عادي بدون build step + CSS + خطوط محلية |
| السكيما الكاملة | `server/schema.sql` |
| الترحيلات | `server/migrations/001-…` إلى `009-…` |

## تشغيل محلي

```bash
npm install
npx wrangler d1 create misk-db          # مرة واحدة، هيطبع database_id
# حط الـdatabase_id في wrangler.prod.toml
npx wrangler d1 execute misk-db --local --file server/schema.sql
npx wrangler dev --config wrangler.prod.toml
```

بعد أول تشغيل، حدّد كلمة سر المدير (مفيش كلمة سر افتراضية في الريبو):

```bash
node server/hash-password.mjs "كلمة السر اللي تختارها"
npx wrangler d1 execute misk-db --local \
  --command "UPDATE settings SET value='<الهاش اللي طلع>' WHERE key='admin_password_hash'"
```

اسم المستخدم الافتراضي `admin`. تقدر تضيف مستخدمين كاشير من صفحة الإعدادات.

## الترحيلات

لو عندك قاعدة قديمة (قبل جدول المستخدمين وصور المنتجات)، نفّذ `008-users.sql` و`009-images.sql` بالترتيب. الاتنين إضافيين بالكامل: مفيش حذف ولا تعديل لبيانات موجودة.

## النشر

```bash
npx wrangler deploy --config wrangler.prod.toml
```

الملف `wrangler.prod.toml` فيه `run_worker_first = ["/api/*", "/img/*"]` عشان الـAPI وصور المنتجات تعدّي على الووركر، والباقي يتقدّم كملفات ثابتة.

## ملاحظات أمان

- مفيش كلمات سر ولا توكنات ولا نسخ من قاعدة البيانات في الريبو. مكان هاش كلمة السر فيه `REPLACE_WITH_YOUR_OWN_HASH`.
- الـsecrets في الإنتاج متخزّنة في متغيّرات الووركر، مش في الكود.
