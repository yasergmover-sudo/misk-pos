# حزمة ٢٤ — CSP في وضع التقرير، 404 للمسارات الغلط، وأيقونات بإصدار

## ١) Content-Security-Policy (report-only)
بتتحط في نفس مكان الهيدرز (`withSecurityHeaders`)، ومش بتمنع أي حاجة — بتقرأ بس:
```
default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self';
manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'
```
`'unsafe-inline'` للسكربت موجود عشان سكربت الثيم المضمّن في `index.html` — من غير كده التقرير هيتزحم بتقريرات مش مفيدة.

## ٢) مسار API مش موجود = 404 مش 401
قبل كده `requireSession` كانت بتشتغل قبل ما نعرف المسار موجود أصلًا، فأي مسار غلط كان بيرجع `unauthorized`. دلوقتي الجذر الأول بعد `/api/` بيتقارن بقائمة الجذور المعروفة، ولو مش موجود بيرجع `404 not_found` قبل أي مصادقة. `/api/nonexistent-endpoint` بقى 404.

## ٣) الأيقونات والمانيفست بقى عليهم `?v=65`
زي الـCSS بالظبط، فبقوا يدخلوا في قاعدة الـ`immutable` بدل `no-cache`. (الـCSS كان عليه `?v=` أصلًا، وكان بيرجع `no-cache` بسبب كاش الحي — بعد الـpurge هيبان `immutable`.)
