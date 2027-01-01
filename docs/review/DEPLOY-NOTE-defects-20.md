# حزمة ٢٠ — حدود اليوم بتوقيت القاهرة + وعد الإنترنت في شاشة الدخول

## ١) حدود اليوم بقت محلية (القاهرة) مش UTC
الفاتورة اللي بتتعمل ١٢:٣٠ بالليل بتوقيت القاهرة بتتسجل بـ٢١:٣٠ UTC من اليوم السابق، فكانت بتقع في كشف اليوم الغلط.

اللي اتغير:
- `getCustomer`: كل استعلامات الكشف (الفواتير، الدفعات، المرتجعات، **الإلغاءات**) بقت `created_at >= ?` / `created_at < ?` بنافذة `cairoMidnightUtc(from)` → `cairoMidnightUtc(to + يوم)`.
- الرصيد الافتتاحي في `getCustomer`: الخمس استعلامات بنفس الطريقة.
- `getSupplier`: دفعات المورد (`supplier_payments`) بنافذة القاهرة.
- **فواتير الشراء سبتها زي ما هي**: `purchase_date` عمود تاريخ بحت بدون وقت، فمقارنته بالتاريخ نفسه صح — تغييرها كان هيكون هو العيب.

`tests/t26.mjs`: فاتورة ١٠٠ على عميل، اتحادد وقتها لـ`2026-12-30T21:30:00Z` (= ١١:٣٠ ليلًا بالقاهرة):
```
30/12 (اليوم المحلي الصح): sale lines 1 | opening 0 | closing 100
31/12 (اليوم اللي بعده) : sale lines 0 | opening 100
29/12 (اليوم اللي قبله) : sale lines 0
```

## ٢) شاشة الدخول ما بقتش توعد بإنترنت
كان مكتوب «نقاط بيع سريعة وشغالة من غير إنترنت»، ومفيش service worker في الشجرة أصلًا — الطلب على `/sw.js` كان بيرجع شل التطبيق بـ`text/html`، فالتسجيل بيفشل بـ`unsupported MIME type`. الوعد اتشال وبقى «نقاط بيع سريعة، وتشتغل من الموبايل والكمبيوتر». مفيش service worker اتضاف، والأوفلاين قرار منتج لصاحب المحل.

## ٣) ليه `/css/*` و`/icons/*` من غير هيدرز — الجواب في الكاش مش في الـconfig
قياس على الحي ببارامتر عشوائي لكل طلب:
```
/css/tokens.css?zz=138887455     200 text/css   cf-cache-status: HIT   cache-control: public, max-age=0, must-revalidate
/icons/misk-app-192.png?zz=181…  200 image/png  cf-cache-status: HIT   cache-control: public, max-age=0, must-revalidate
/definitely-not-a-file.css       200 text/html  cf-cache-status: HIT   cache-control: public, max-age=0, must-revalidate
```
`cf-cache-status: HIT` على URL ببارامتر عشوائي معناها إن كلاودفلير مش بيفرّق بالـquery string، وبيرجّع نسخة متكاشة من قبل ما الـworker يشوف الطلب. يعني الرد مش جاي من الـworker أصلًا. الحل: purge للكاش على الحي (أو Cache Rule بتستثني المسارات دي)، وبعدها القياس هيتطابق مع الـworker.
