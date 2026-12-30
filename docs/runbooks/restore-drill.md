# تمرين استرجاع قاعدة البيانات (Restore drill)

الهدف: التأكد إن نسخة قاعدة الإنتاج بتنفع فعلاً للاسترجاع، مش بس موجودة.

## الإجراء (بيتعاد كل شهر)

```bash
export CLOUDFLARE_API_TOKEN=...        # توكن الحساب، مش بيتخزن في الريبو

# 1. تصدير قاعدة الإنتاج
npx wrangler d1 export misk-db --remote --output backups/misk-db-$(date +%Y%m%d-%H%M).sql

# 2. عدّاد الإنتاج (المرجع اللي هنقارن بيه)
npx wrangler d1 execute misk-db --remote --json --command \
 "SELECT (SELECT count(*) FROM products) products,(SELECT count(*) FROM sales) sales,
         (SELECT count(*) FROM customers) customers,(SELECT count(*) FROM suppliers) suppliers,
         (SELECT count(*) FROM purchases) purchases,(SELECT count(*) FROM returns) returns,
         (SELECT count(*) FROM expenses) expenses,(SELECT count(*) FROM expense_categories) cats,
         (SELECT count(*) FROM settings) settings,(SELECT count(*) FROM users) users,
         (SELECT count(*) FROM sessions) sessions;"

# 3. قاعدة مؤقتة للتمرين
npx wrangler d1 create misk-restore-drill

# 4. الاستيراد
npx wrangler d1 execute misk-restore-drill --remote --file backups/<الملف>.sql -y

# 5. نفس العدّاد على القاعدة المسترجعة، ولازم يطابق الإنتاج ١٠٠٪

# 6. التأكد إن حساب المدير اترجع سليم
npx wrangler d1 execute misk-restore-drill --remote --json --command \
 "SELECT count(*) same FROM users u, settings s
  WHERE s.key='admin_password_hash' AND u.password_hash=s.value;"

# 7. حذف قاعدة التمرين
npx wrangler d1 delete misk-restore-drill
```

## نتيجة أول تمرين — ٣٠ ديسمبر ٢٠٢٦، ٠٦:٥٠

- التصدير: `backups/misk-db-20261230-0650.sql` (11,905 بايت).
- العدّادات: مطابقة تماماً بين الإنتاج والمسترجعة.

| | products | sales | customers | suppliers | purchases | returns | expenses | cats | settings | users | sessions |
|---|---|---|---|---|---|---|---|---|---|---|---|
| الإنتاج | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 6 | 4 | 1 | 6 |
| المسترجعة | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 6 | 4 | 1 | 6 |

- هاش كلمة سر المدير في القاعدة المسترجعة مطابق لهاش الإعدادات: `same = 1`.
- قاعدة التمرين اتحذفت بعد التحقق.

## ملاحظات

- التمرين بيتعمل على قاعدة مؤقتة دايماً. ممنوع الاستيراد فوق قاعدة الإنتاج.
- لو العدّادات اختلفت، ده تحقيق قبل أي حاجة تانية: التصدير ناقص أو الملف قديم.
- ملفات التصدير فيها هاش كلمة السر وتوكنات جلسات — متتحطش في الريبو ولا تتبعت لحد.
