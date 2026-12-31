# سويت الاختبارات (29 ملف) — إزاي تشتغل من الريبو

## اللي لازم يكون موجود في الريبو
```
tests/fixes/                 ← ٢٩ ملف مرقّم + h.mjs (المساعد)
tests/lib.mjs                ← بيتستورد من كل الاختبارات
tests/d1-shim.mjs            ← بيتستورد من lib.mjs
tests/worker.js              ← سيملينك: ln -s ../server/worker.js tests/worker.js
prod/misk-prod-backup.sql    ← داتا الاختبار (منضّفة، ١٠ كيلو)
```

## التشغيل (من جذر الريبو)
```
ln -s ../server/worker.js tests/worker.js      # مرة واحدة
export MISK_BASE=http://127.0.0.1:8787 \
       MISK_DB=/tmp/misk-dev.sqlite \
       MISK_CASHIER_USER=cashier1 MISK_CASHIER_PASS=cashpw
for f in tests/fixes/[0-9]*.mjs; do node "$f"; done
```
محتاج سيرفر ديف شغّال على `MISK_BASE` (السويت بتتكلم HTTP) + كروم هيدلس ببورت CDP 9345 للاختبار 27.

## حساب الأدمن في الفيكستشر
- المستخدم: `admin`
- الباسورد: `test-admin-pass`
- الهاش في `prod/misk-prod-backup.sql` هو pbkdf2-sha256 بنفس إعدادات الإنتاج (100000 دورة، 64 بايت) لنفس الباسورد ده.

الاختبارات نفسها بتستبدل الهاش بـ`admin` جوه الداتابيز المؤقتة قبل ما تشتغل (في `h.mjs`)، فالباسورد ده للفيكستشر بس.

## الفيكستشر منضّف
- **كل** سطور `INSERT INTO "sessions"` اتشالت (كانت ٣ توكنات حقيقية). الجدول موجود، الداتا لأ.
- `admin_password_hash` الحقيقي اتشال واتبدّل بهاش الاختبار.
- مفيش customers ولا users ولا موردين ولا أرقام تليفون ولا أسماء ناس في الفيكستشر — الجداول اللي فيه: `settings` · `expense_categories` · `sqlite_sequence`.

## اللي اتغيّر في ٤ ملفات (بس)
المسارات كانت مكتوبة بالحرف `/workspace/misk-fix/...` — بقت نسبة لجذر الريبو (`import.meta.url` + `../..`)، مع نفس متغيرات البيئة اللي كانت موجودة:
- `tests/fixes/h.mjs` — DUMP + مجلد المايجريشنز
- `tests/fixes/13-schema.mjs` — schema.sql + DUMP + مجلد المايجريشنز
- `tests/fixes/21-stock-tester-expiry.mjs` — DUMP
- `tests/fixes/04-sale-discount.mjs` — مسار sale.js

مفيش أي تغيير في منطق أي اختبار.

## التحقق
اتشغّلت من نسخة على شكل ريبو (`/tmp/repo-sim`، من غير أي `/workspace` في المسارات) وبالفيكستشر المنضّف: **29/29 نجحت**.
