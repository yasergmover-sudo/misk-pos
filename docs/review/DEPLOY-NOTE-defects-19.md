# حزمة ١٩ — إجمالي الفواتير، robots.txt، و404 للملفات الغايبة

## ١) `/api/sales`: الإجمالي ما بقاش يشمل الملغي
- `sum_total` و`sum_paid` و`sum_remaining` بقت بتجمع الصفوف الحية بس (`cancelled_at IS NULL`).
- الصفوف بقت فيها `cancelled_at` و`cancel_reason`، والرد فيه `cancelled_count` و`sum_cancelled`.
- الفاتورة الملغية **بتفضل في القائمة** عشان تبان، لكن مش في الإجمالي.

قبل: فاتورتين (100 و70) واحدة اتلغت → `sum_total = 170`. بعد: `sum_total = 100`, `cancelled_count = 1`, `sum_cancelled = 70`.

## ٢) `robots.txt`
ملف حقيقي في `public/`: `User-agent: *` / `Allow: /` / `Disallow: /api/`. قبل كده كان الـSPA fallback بيرد بـ`index.html` و`text/html`.

## ٣) مسار شكله ملف ومش موجود = 404 حقيقي
في `routeRequest`: لو الرد جاي HTML والمسار فيه امتداد (ومش `.html`)، بيرجع 404 نصي. المسارات العادية (client routes) لسه بترجع الشل.

`/sw.js` و`/anything.js` و`/missing.css` → 404 `text/plain`. `/reports` و`/` → الشل 200. **مفيش service worker، ومش هيتعمل** — ده قرار منتج مش إصلاح عيب.
