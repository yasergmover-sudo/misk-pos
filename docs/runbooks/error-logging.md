# تسجيل الأخطاء والتنبيه

## اللي اتعمل في الكود

1. جدول `error_log` (ترحيل `010-error-log.sql`): `ts, method, path, message, stack`.
2. دالة `logError` في `server/worker.js` بتكتب أي استثناء غير متوقع في `/api/*` جوه الجدول.
   - مكتوبة بحيث لو الكتابة نفسها فشلت، الطلب يكمّل ويرجع 500 عادي. التسجيل مايكسرش الطلب.
3. الـAPI بيرجع نفس الرد القديم (`server_error` / 500) — مفيش تغيير في السلوك الظاهر للمستخدم.

## إزاي تقرا الأخطاء

```bash
npx wrangler d1 execute misk-db --remote --command \
  "SELECT ts, method, path, message FROM error_log ORDER BY id DESC LIMIT 50;"
```

أو من غير توكن، من داشبورد Cloudflare → Workers & Pages → misk → D1 → misk-db → Console.

## الخيارات للتنبيه — من الأرخص للأغلى

| الخيار | التكلفة | اللي محتاجه |
|---|---|---|
| جدول `error_log` + استعلام (اللي فوق) | صفر | خلاص شغال |
| Workers Logs (سجلات حية في الداشبورد) | مجاني في الحد المسموح | تشغيله من Settings → Observability (زرار واحد) |
| تنبيه تيليجرام من الـWorker | صفر | توكن بوت + chat_id |
| Logpush / Workers Observability مدفوع | بفلوس | مش محتاجينه دلوقتي |

## تنبيه تيليجرام — اللي محتاجه بالظبط

1. بوت من `@BotFather` (أو بوت موجود عنده) → التوكن.
2. `chat_id` بتاعه (يبعت رسالة للبوت، وبعدين `getUpdates` بيطلع الـid).
3. الاتنين يتخزنوا كـsecrets على الووركر (`wrangler secret put TELEGRAM_BOT_TOKEN` و`TELEGRAM_CHAT_ID`)، مش في الكود ولا في الريبو.
4. بعدها `logError` تبعت رسالة قصيرة: المسار + نص الخطأ + الوقت. بمعدل أقصى رسالة كل دقيقة، عشان لو حصل خطأ متكرر ميعملش سبام.

الحاجة الوحيدة الناقصة للتنبيه: التوكن والـchat_id من عنده. مش هتخلق بوت من غير إذنه.
