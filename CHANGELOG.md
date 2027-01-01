## 2027-01-01 — sale 3: full 80mm receipt + saved-invoice toast
- ما اتغير: ورقة الإيصال على 80mm بقت بعرض الورق (`box-sizing: border-box`, `padding: 0` في الطباعة)، صفوف الإجمالي/المدفوع/المتبقي بتلف بدل ما تتقص، وجدول المرتجعات على 80mm بقى عمودين (التاريخ + قيمة المرتجع) بعرض 54/46. وبانل «تم حفظ الفاتورة» بقى toast ثابت فوق المحتوى بدل ما يتزحشر في عمود، و«الإجمالي» بقى بيتحسب من `sale.total + sale.tax_amount` بدل `grandTotal` اللي ما كانش موجود (كان بيطلع صفر). ورد إنشاء الفاتورة بقى فيه `tax_amount` و`tax_rate`.
- الملفات: `server/worker.js`, `public/pages/sale.js`, `public/css/sale.css`, `public/css/invoice.css`, `public/js/app.js` (ASSET_VERSION 37), `public/index.html` (`app.js?v=37`). مفيش ميجريشن.
- اتجرب على الحي: رد البيع فيه `total`/`tax_amount`/`tax_rate`؛ البانل على ١٠٢٤ و٣٩٠: «الإجمالي 450 ج.م · التكلفة 240 ج.م · الربح 210 ج.م» (`position: fixed`، مش مقصوص)؛ إيصال 80mm: PDF **227.04 × 841.92 pts = 80mm** والإجمالي/المدفوع ظاهرين كاملين؛ إيصال فيه مرتجع على 80mm: جدول عمودين و«مرتجع −200» و«الصافي 200» ظاهرين ومفيش قص في الطباعة (على الشاشة الورقة أوسع من العمود بـ٣١px لأن قاعدة العمودين للطباعة بس)؛ A4 زي ما هو (٤ مستندات صفحة واحدة لكل واحد، 594.96 × 841.92)؛ ٨ صفحات بصفر أخطاء؛ صفر فرق `stock_qty` مقابل `SUM(qty)`.

## 2027-01-01 — sale 2: open-shift guard, invoice cancel (migration 042), role rejection
- ما اتغير: بيع كاش بمدفوع > ٠ من غير وردية مفتوحة بقى `409 shift_required`، والفاتورة بتتسجل بـ`shift_id`؛ `POST /api/sales/:id/cancel` للمدير (سبب إلزامي، مخزون راجع + حركة `adjustment` مربوطة برقم الفاتورة + `cash_in` في الدرج + حذف `customer_payments` وإعادة حساب رصيد العميل + `sale.cancel` في الـaudit، ممنوع لو عليها مرتجع، idempotent)؛ رتبة غير manager/cashier بترجع `400 invalid_role` بدل التحويل الصامت.
- الملفات: `server/migrations/042-sale-cancel.sql` (٤ أعمدة + فهرسين)، `server/worker.js`, `public/pages/returns.js`, `public/css/returns.css`, `public/js/app.js` (ASSET_VERSION 36), `public/index.html` (`app.js?v=36`).
- الميجريشن اتطبقت قبل الكود: الصفوف قبل وبعد زي ما هي (٢٧ بيعة · ٣٠ بند · ٥ عملاء · ٤ دفعات · ٦٥ حركة · ١٠ ورديات) والأعمدة والفهرسين موجودين.
- اتجرب على الحي: كاش بدون وردية `409 shift_required` · بطاقة بدون وردية `200` · كاش بمدفوع ٠ (آجل) بدون وردية `200` · كاش مع وردية `200` و`shift_id` متسجل؛ إلغاء فاتورة ٢٠٠ كاش → المخزون رجع ٦→٧ وحركة `adjustment +1 @240` بملاحظة «إلغاء فاتورة #029» ودرج `cash_in 200` وسطر audit `sale.cancel`؛ إلغاء ١٠٠ مدفوع ٤٠ → `cash_in 40` بس ورصيد العميل رجع ٧٠٠→٦٤٠؛ من غير سبب `400 reason_required` · تاني مرة `already_cancelled` من غير كتابة · عليها مرتجع `409 has_returns` · كاشير `403` · رتبة warehouse `400 invalid_role`؛ نقد الوردية المتوقع ٢٤٠ = حركات الإلغاء بس والفواتير الملغية مش محسوبة؛ إجمالي اليوم ٢٠٠ بعد استبعاد الملغية؛ الطباعة صفحة واحدة لكل واحد؛ ٨ صفحات بصفر أخطاء؛ صفر فرق بين `stock_qty` و`SUM(qty)`.

## 2027-01-01 — sale: permission gate, clear not-sellable message, movement cost
- ما اتغير: حارس صلاحية `sales` على `POST /api/sales` (كان مفتوح لأي مستخدم مسجل)، ورد `409 product_not_sellable` برسالة عربية للصنف غير المخصص للبيع و`404 product_not_found` للصنف المش موجود، وحركة `sale` بقت تاخد `avg_cost` الأول وبعده `cost_per_unit` زي الفاتورة.
- الملفات: `server/worker.js` (مفيش تغيير واجهة، مفيش رفع رقم نسخة).
- اتجرب على الحي: كاشير بدون صلاحية `sales` → `GET 403` و`POST 403` (رجّعت الصلاحية بعد الاختبار وتأكدت إنها رجعت 1)؛ بيع «كحول» (supply) → `409 product_not_sellable` برسالة «الصنف «كحول» مش مخصص للبيع (نوعه supply).»؛ بيع صنف resale → حركة `-1 @240` = `avg_cost` = تكلفة الفاتورة 240؛ ضريبة ١٤٪ على ٣×٣٣٫٣٣ → ٩٩٫٩٩ وإجمالي ١٤٫٠٠ ومدفوع ١١٣٫٩٩، ومع خصم ١٠٪ → ٨٩٫٩٩ و١٢٫٦٠؛ آجل بدون عميل `400 customer_required`، بيع ٩٩٩٩ من متاح ٩ `409 insufficient_stock`، دفع أكبر من الإجمالي `400 invalid_paid`؛ الطباعة الأربعة صفحة واحدة؛ ٨ صفحات بصفر أخطاء؛ والتفقيط رجع زي ما هو مع صفر فرق بين `stock_qty` و`SUM(qty)`.

## 2027-01-01 — stock ledger reconciliation on misk-2 (adjustment to stock_qty)
- ما اتغير: حركة `adjustment` واحدة لكل صنف فرقه ≠ ٠ بقيمة الفرق بالظبط، ملاحظة «مطابقة سجل المخزون مع الرصيد الحالي»، مرجع `reconcile:20270101`، `user_id` NULL. `stock_qty` نفسه ما اتغيرش. علامة `settings.data_reconcile_stock_20270101 = done` + شرط `NOT EXISTS` على (المرجع، الصنف) بيمنعوا التكرار (إعادة التنفيذ = ٠ تغييرات).
- الملفات: داتا فقط على `misk-2-db`، مفيش كود.
- اتجرب: ١٠ حركات (٩٧–١٠٦) — ٨ موجبة بمجموع ٤٣٩ و٢ سالبة بمجموع ٤١٧. الحركات ٥٥ → ٦٥، وارد ١٢٧٢ → ١٧١١، منصرف ٨١ → ٤٩٨. الأصناف اللي فيها فرق ١٠ → **٠**، و`stock_qty` لكل الأصناف زي ما هو. الشاشة: ٦٥ صف · وارد ١٬٧١١ · منصرف ٤٩٨ = نفس الداتابيز، وصفر أخطاء كونسول.

## 2027-01-01 — supplier payment at purchase + receipt paid/remaining
- ما اتغير: `createPurchase` بقى يكتب صف في `supplier_payments` لما `paid > 0` ومعاه مورد في نفس الـbatch (فاتورة + مخزون + حركة + درج + دفعة)، والإيصال بقى بيوري «المدفوع» و«المتبقي» (المتبقي بيختفي لما الفاتورة تبقى مدفوعة بالكامل).
- الملفات: `server/worker.js`, `public/js/invoice.js`, `public/css/invoice.css`, `public/js/app.js` (ASSET_VERSION 34), `public/index.html` (`app.js?v=34` — بقوا متساويين).
- اتجرب على الحي: شراء ١٨٠ مدفوع ١٠٠ كاش → صف `supplier_payments` ١٠٠ (ملاحظته فيها رقم الفاتورة، `created_by admin`) وحركة درج `cash_out 100` واحدة بس والفاتورة `paid 100 / remaining 80`؛ الكشف بقى فيه سطر الفاتورة وسطر الدفعة والرصيد نزل ١٠٠ بالظبط؛ دفعة ٥٠ كمان من شاشة الموردين → سطر تالت والرصيد نزل ٥٠ كمان (مفيش عدّ مزدوج)؛ إيصال فاتورة ٣٢٠ مدفوعة ٠ → «المدفوع 0.00» و«المتبقي 320.00»؛ إيصال فاتورة مدفوعة بالكامل → «المدفوع» بس من غير «متبقي».

## 2027-01-01 — polish: mobile return button + invoices table on 1024
- ما اتغير: فوتر المرتجع على الموبايل بقى `grid-template-columns: 1fr` فالزرار بعرض الفوتر، وجدول الفواتير بين ٦٠١ و١٤٠٠ بقى يلف بدل السكرول الأفقي وعمود «إجراءات» ظاهر كامل. ASSET_VERSION 35 و`index.html` بيطلب `app.js?v=35`.
- الملفات: `public/css/returns.css`, `public/js/app.js`, `public/index.html`.
- اتجرب على الحي: ٣٩٠ الفوتر ٣٢٨ والزرار ٣٢٨ (`grid-template-columns: 328px`) وصف البند ٢٧٧px؛ ١٠٢٤ `tableWidth 717 = wrapWidth 717 = scrollWidth` وعمود «إجراءات» فيه «عرض مرتجع»؛ ١٤٠٠ `1044 = 1044`؛ الطباعة (إيصال · إيصال مرتجع · كشف عميل · كشف مورد) صفحة واحدة لكل واحد؛ ٨ صفحات + ٥ تابات بصفر أخطاء كونسول.

## 2027-01-01 — stock 3: movements filters, filtered totals, 1024 layout
- ما اتغير: فلاتر النوع/الصنف/من-إلى تاريخ في تاب «سجل الحركة»، إجماليات محسوبة على نتيجة الفلتر (وارد/منصرف/عدد)، زرار «مسح الفلتر» بيتعطل لما مفيش فلتر، وجدول الحركة بقى `min-width: 0` مع عمود «التفاصيل» بيلف بدل ما يتقص. كمان ضم ٢٧ سطر حفظ مكان السكرول في `stock.js` (كانت محلية مش منشورة).
- الملفات: `public/pages/stock.js`, `public/css/stock.css`, `public/js/app.js` (ASSET_VERSION 33), `public/index.html` (`app.js?v=34`).
- اتجرب على الحي: بدون فلتر ٤٧ حركة · وارد ٩١٢ · منصرف ٨١ (= نفس أرقام الداتابيز)؛ فلتر النوع شراء ٢ · ٣٠٠ · ٠؛ فلتر الصنف ٩ ١٣ · ٠ · ١٣؛ فلتر تاريخ ٢٠٢٦-١٢-٣١ ٣٠ · ٦٠٧ · ٥٤؛ مسح الفلتر رجّع ٤٧ والزرار اتعطّل. على ١٠٢٤ `scrollWidth 791 = clientWidth 791` واسم الصنف كامل. الثمانية صفحات + الخمس تابات بصفر أخطاء كونسول، والطباعة (إيصال/إيصال مرتجع/كشف عميل/كشف مورد) صفحة واحدة لكل واحد.

## 2027-01-01 — data settlement on misk-2 (historical purchases + opening balance)
- ما اتغير: ٧ حركات `purchase` من `purchase_items` للفواتير ١،٥،٦،٧،٨،٩ بمرجع `purchase:<id>` وملاحظة «تسوية بيانات قديمة»، والست فواتير بقوا `received` و`received_qty = qty`؛ وحركة `stock_in` واحدة للصنف ٣ (عبير الورد الطائفي، نوعه oil) بمرجع `settlement:opening:3` وملاحظة «رصيد افتتاحي — تسوية بيانات قديمة». العلامة `settings.data_settlement_stock_20270101 = done` بتمنع التكرار. `user_id` في الحركات NULL.
- اتجرب: الحركات ٤٧ → ٥٥، وارد ٩١٢ → ١٢٧٢، منصرف ٨١ زي ما هو؛ استعلام «فواتير شراء من غير حركة» ٦ → ٠، و«أصناف رصيدها > ٠ وملها حركة» ١ → ٠. لسه فيه ١٠ أصناف `stock_qty` ≠ `SUM(qty)` — متسجلين في التقرير ومش متصلحين.

## 2027-01-01 — stock 2: purchases restock + stock movements screen
- ما اتغير: `POST /api/purchases` بقى يزوّد `stock_qty` ويحسب متوسط التكلفة المرجّح ويحدّث `last_cost`، وبيكتب حركة `purchase` بالمرجع `purchase:<id>`، والفاتورة بتتسجل `received` و`received_qty` من أول لحظة، والدرج بيطلع `cash_out` بالمبلغ المدفوع.
- الملفات: `server/worker.js` (ميجريشن 041 زي ما هي، نفس الهاش `5259691a` — مفيش ميجريشن جديد).
- اتصلح: الشراء كان بيسجل الفاتورة وحركة الدرج من غير ما يلمس المخزون ولا يكتب حركة مخزن.
- اتجرب على الحي: شراء ١٠×٢٠ نقدي زوّد الرصيد ١٠، حركة `purchase 10 @20` بمرجع `purchase:15`، `received_qty 10`، `cash_out 200`؛ شراء ٥×٦٠ → الرصيد ١٥ والمتوسط ٣٣.٣٣؛ تنبيه الرصيد بيتقفل لما الرصيد يرجع فوق الحد الأدنى وبيرجع تاني مرة واحدة لما ينزل؛ تاب «سجل الحركة» بيعرض ٤٧ حركة الأحدث الأول؛ الإيصال وإيصال المرتجع وكشف العميل وكشف المورد كل واحد صفحة A4.


## 2027-01-01 — print settings (shop identity on the receipt)
- ما اتغير: اسم المحل/التليفون/العنوان/عنوان الإيصال/التذييل/مقاس الورق بقوا يظهروا في الإيصال، والسايدبار وعنوان التاب بقوا ياخدوا اسم المحل.
- الملفات: `public/pages/returns.js`, `public/pages/dashboard.js`, `public/js/app.js`, `public/js/invoice.js`, `public/css/invoice.css`.
- اتصلح: `@page size: 80mm auto` (كروم بيتجاهله) — اتحول لـ`80mm 297mm`.
- اتجرب: فتح الإيصال على الحي، الستة إعدادات ظاهرة، 80mm = 227.04×841.92pt، A4 = 594.96×841.92pt.

## 2027-01-01 — 80mm receipt layout
- ما اتغير: كلاس `is-80mm`، عمودين (الصنف + الإجمالي)، الكمية×السعر تحت اسم الصنف، التذييل بيلتف.
- الملفات: `public/js/invoice.js`, `public/css/invoice.css`.
- اتجرب: ٨ أصناف ٥×٦٠ + ٣×٥٠ = ٤٥٠ بخصم ٥٠ → الإجمالي ٤٠٠، صفحة واحدة ٨٠.١×٢٩٧ مم، التذييل كامل، وA4 فيه عمود الكمية.

## 2027-01-01 — full backup export (v2)
- ما اتغير: `GET /api/backup/export` بيرجّع ٣٠ جدول بصيغة `misk-backup` v2، ومفاتيح الإعدادات السرية (`admin_password_hash` وأي key فيه password/hash/secret/token/key) مش بتتصدّر وبتفضل زي ما هي عند الاسترجاع، و`password_hash`/`must_change_password` مش في جدول users.
- الملفات: `server/worker.js`, `public/pages/settings.js`.
- اتصلح: تسريب `admin_password_hash` في ملف التصدير.
- اتجرب: تصدير حي ٨٥ كيلو / ٣٠ جدول / ١٣ مفتاح إعدادات / صفر pbkdf2، كاشير 403، ملف تالف 400، دورة استرجاع كاملة رجّعت كل رقم، هاش الأدمن متطابق قبل وبعد.

## 2027-01-01 — tax (migration 039)
- ما اتغير: أعمدة `tax_rate`/`tax_amount` على `sales` و`returns` بـDEFAULT 0، مفتاح «تفعيل الضريبة» + نسبة، الإيصال بقى ٣ سطور (قبل الضريبة/الضريبة/الإجمالي).
- الملفات: `server/migrations/039-tax.sql`, `server/worker.js`, `public/pages/settings.js`, `public/pages/sale.js`, `public/js/invoice.js`, `public/css/sale.css`, `public/css/settings.css`.
- اتجرب: ٣ فواتير قديمة ضريبتها صفر، رفض نسبة ٠/١٠١/سالبة، بيعة ١٠٠ بضريبة ١٤٪ (tax_amount 14, paid 114)، مرتجع رجّع ١١٤ بالضريبة، تقرير المبيعات ١٠٠ قبل الضريبة.

## 2027-01-01 — settings closure (permissions + audit detail)
- ما اتغير: السايدبار بيفلتر حسب الصلاحية، صفحة «مش مسموح»، رسائل تحقق عربية، سجل المراجعة بقى فيه القيمة القديمة والجديدة.
- الملفات: `server/worker.js`, `public/js/app.js`, `public/js/router.js`, `public/pages/settings.js`.
- اتجرب: الثمانية صفحات + الخمس تابات بصفر أخطاء كونسول، كاشير بصلاحية البيع بس شاف ٤ عناصر في السايدبار و«مش مسموح» على الإعدادات، رسالة كلمة السر بقت عربية.
- لسه مفتوح: `POST /api/expenses` مش متحقق من صلاحية المصروفات (كاشير بصلاحية البيع بس قدر يعمل مصروف لما الوردية مفتوحة)، و`GET /api/suppliers` و`GET /api/customers` بيرجعوا بيانات من غير صلاحية، وإنشاء مستخدم بيقبل `manager`/`cashier` بس فالرتب المخصصة مش بتتعيّن.

## 2027-01-01 — expenses + permissions (migration 040) + role label fix
- ما اتغير: صلاحية على المصروفات، تصنيفات من الداتابيز (`expense_categories.active`)، تعديل/حذف/فلترة بالتاريخ، رفض التاريخ المستقبلي والتصنيف الوهمي، الموردين والعملاء بقوا متحكمين بالصلاحية (والعملاء من غير أرصدة لغير المصرح)، الرتب المخصصة بقت تتعيّن، واسم الرتبة بيتقرا من جدول `roles` في ليستة المستخدمين والتوب بار.
- الملفات: `server/migrations/040-expense-categories-active.sql`, `server/worker.js`, `public/pages/expenses.js`, `public/pages/settings.js`, `public/js/app.js`, `public/js/role.js`, `public/css/expenses.css`, `public/login.html`, `public/change-password.html`.
- اتصلح: `POST /api/expenses` كان من غير تحقق صلاحية (اتأكد حي: 403 لكاشير بصلاحية البيع بس)، `GET /api/suppliers` و`GET /api/customers` كانوا بيرجعوا بيانات وأرصدة لأي مستخدم، إنشاء مستخدم كان بيقبل manager/cashier بس، و`wh1` كان بيظهر «كاشير» وهو warehouse.
- اتجرب على مسك ٢: migration 040، الثمانية صفحات والخمس تابات بصفر أخطاء كونسول، إضافة/تعديل/حذف مصروف (25 → 40 → محذوف)، فلترة بالتاريخ (٢ مصروفات بإجمالي ٣٠٠)، تاريخ مستقبلي 400، تصنيف وهمي 400، كاشير sales-only 403 على المصروفات والموردين والعملاء من غير أرصدة، وwh1 شايف صفحتين بس.

## 2027-01-01 — suppliers + role labels + negative drawer (3 packages, one deploy chain)
- **الموردين** (`server/worker.js`, `public/pages/suppliers.js`, `public/pages/purchases.js`, `public/css/suppliers.css`): كشف الحساب بقى محتاج `manager` أو صلاحية `suppliers` (كان مفتوح لأي مستخدم)، كل عمليات الموردين على الصلاحية مش الدور، الدفعة بقت batch واحدة مع FIFO وحركة درج، كشف الحساب فيه رصيد جاري وفلتر تاريخ، تحقق تليفون ومنع تكرار، وسجل مراجعة بـ`supplier.payment` بالتفاصيل.
- **أسماء الرتب** (`public/js/role.js`, `public/js/app.js`, `public/pages/settings.js`): manager → مدير، cashier → كاشير، warehouse → أمين مخزن، sales → مبيعات، accountant → محاسب، والرتب المخصصة باسمها.
- **الدرج السالب** (`public/pages/dashboard.js`, `public/css/dashboard.css`): النقدية المتوقعة بتتعرض بقيمتها الحقيقية السالبة مع تنبيه عربي (أقوى فوق ٥٠ ج.م)، ونفس الحاجة جوه مودال إقفال الوردية.
- اتجرب على مسك ٢ (`8dee86b1` ← `8ecfc952` ← `87f4183e`): مورد + فاتورتين آجل ٦٠٠/٤٠٠ + دفعة ٧٠٠ → الرصيد ٣٠٠، الأولى ٦٠٠/٠، التانية ١٠٠/٣٠٠، حركة درج `cash_out 700`، وسجل مراجعة `supplier.payment` بـ`applied_to [12,13]` و`balance_after 300`. الثمانية صفحات والخمس تابات بصفر أخطاء كونسول. موبايل ٣٩٠: آخر كارت بيقف ٥٨px فوق التاب بار.
- ما اتجربش: الطباعة الفعلية من كشف الحساب (الزرار موجود لكن الفتح الآلي للكشف ما نجحش والـPDF طلع فاضي).

## 2027-01-01 — customers page + print fix (v2)
- ما اتغير: صفحة العملاء (كشف حساب بفلتر تاريخ ورصيد افتتاحي ورصيد جاري وطباعة، دفعات ذرية، إضافة/تعديل)، وإصلاح الطباعة: `invoice.css` بقى `body:has(dialog.invoice-dialog)` بدل القاعدة العامة، و`statement-print.css` جديد كل قواعده محصورة بـ`body:has(.statement-print)` من غير أي `visibility:hidden` عام.
- الملفات: `server/worker.js`, `public/index.html` (app.js?v=30 + link للـcss الجديد), `public/js/app.js` (ASSET_VERSION 29), `public/css/statement-print.css` (جديد), `public/css/customers.css`, `public/css/invoice.css`, `public/pages/customers.js`, `public/pages/sale.js`, `public/pages/suppliers.js`.
- اتصلح: الطباعة كانت بتطلع ورقة فاضية لأي كشف (القاعدة العامة في `invoice.css`). النسخة الأولى من `statement-print.css` كسرت طباعة الإيصال بـ`body * { visibility: hidden }` فرجعت عنها ونزلت النسخة دي.
- اتجرب على مسك ٢ (`f8822f78`): إيصال ٨٢ كيلو / ٣٤٤ حرف · كشف عميل ١١٥ كيلو / ١٢٨٠ حرف · كشف مورد ١١٦ كيلو / ١٤٨٥ حرف، التلاتة صفحة واحدة A4 ومفيش «لوحة التحكم» في أي واحد. رصيد افتتاحي ٥٠٠٠ ظهر مع فلتر من ٢٥-١٢-٢٠٢٦، الرصيد النهائي = outstanding. كشف ٦١ فاتورة طبع كامل من غير سقف. دفعة مع تعطيل جدول الدرج رجّعت 500 `payment_failed` والأرقام ما اتغيرتش.

## 2027-01-01 — invoices & returns (permissions, drawer, atomicity, return trace)
- ما اتغير: `GET/POST /api/returns` بقت على صلاحية `returns`، `GET /api/sales` و`/api/sales/:id` على صلاحية `sales`. الاسترداد الكاش بيكتب `drawer_movements` (`cash_out` · «استرداد مرتجع» · `return:<id>`) جوه نفس الـbatch، وتحديث رصيد العميل بقى statement جوه الـbatch كمان (أي فشل = 500 `return_failed`). المرتجع بقى ظاهر في كشف العميل (سطر «مرتجع»)، وفي قسم «مرتجعات على الفاتورة» في شاشة الفاتورة، وفي الإيصال المطبوع («مرتجع − ٩٩.٧٥» و«الصافي بعد المرتجع»). `sales.total` ما اتغيرش.
- الملفات: `server/worker.js`, `public/index.html` (v=31), `public/js/app.js` (ASSET_VERSION 30), `public/js/invoice.js`, `public/css/invoice.css`, `public/css/returns.css`, `public/pages/returns.js`, `public/pages/customers.js`.
- اتجرب على مسك ٢ (`4b79ae1d`): صلاحيات (sales-only: returns 403/403، sales 200)، ذرّية (تعطيل جدول الدرج → 500 `return_failed` ومفيش أي تغيير)، ٣ مرتجعات على نفس البند باسترداد ٩٩.٧٥ لكل واحد والمخزون +١ كل مرة والرابع 409 `invalid_return_qty`، حركة درج `cash_out 99.75`، وإيصال/كشف عميل/كشف مورد كلهم صفحة واحدة A4 بمحتوى ومفيش سايدبار. موبايل ٣٩٠: كروت الفواتير كاملة الخانات و«الرقم» فيه رقم الفاتورة بس.

## 2027-01-01 — returns money rule (allocation before cash)
- ما اتغير: الاسترداد بقى بيتحسب على مستوى العميل مش الفاتورة. زيادة المرتجع تتخصم من أقدم فاتورة عليها باقي الأول، والكاش يخرج بس للباقي اللي مالوش مكان. كشف العميل بقى يعرض سطر «استرداد نقدي» لما كاش يخرج فعلاً.
- الملفات: `server/worker.js`, `public/pages/customers.js` (الباقي زي ما هو).
- اتصلح: الكود القديم كان بيطلّع كاش من الدرج حتى لو العميل عليه ديون تانية، والكشف كان ناقصه سطر الاسترداد النقدي.
- اتجرب على مسك ٢ (`9a4b79ca`): آجلة ٣٩٩ مدفوع ٠ + مرتجع ٩٥ → استرداد ٠ وصفر `cash_out` والرصيد ٣٠٤ والكشف سطرين · كاش مدفوعة + مرتجع ٩٥ → `cash_out 95` والرصيد ٠ والكشف ٤ سطور فيه «استرداد نقدي» · كاش مدفوعة + فاتورة ٢٥٠ → صفر `cash_out` والرصيد ١٥٥ والفاتورة التانية paid 95 / remaining 155.

## 2027-01-01 — stock: cost adjustment movement, damaged return, migration 041
- ما اتغير: migration `041` بتعيد بناء `stock_movements` وتضيف `cost_adjustment` للـCHECK. تغيير تكلفة صنف ليه حركات بقى يسجّل حركة `cost_adjustment` (qty 0، unit_cost الجديدة، ملاحظة «قديم → جديد»، user_id) والمتوسط `avg_cost` و`last_cost` ما بيتلمسوش. المرتجع التالف بيرجع فلوس للعميل من غير ما يرجّع للمخزون، وبيسجّل حركة `adjustment` بـqty 0 وملاحظة «تالف — مرتجع».
- الملفات: `server/migrations/041-stock-cost-adjustment.sql`, `server/worker.js`, `public/index.html`, `public/js/app.js`, `public/css/returns.css`, `public/pages/returns.js`.
- اتجرب على مسك ٢ (`65cc571a`): الهجرة طُبّقت والحي ٤٧ صف `stock_movements` قبل وبعد بنفس المجموع (٨٣١) ونفس أقصى id (٧٤). تغيير تكلفة المنتج ١١ من ٢٤٠ لـ٣٠٠ → `cost_per_unit 300` و`avg_cost 240` و`last_cost 240` وحركة `cost_adjustment` واحدة بملاحظة «240 → 300» و`user_id 1`. مرتجع تالف من فاتورة ٣×١٠٠ → المخزون ٧ قبل وبعد، `restocked 0`، استرداد ١٠٠ كاش، حركة تالف qty 0، ورصيد العميل ٠.
- ما اتحققش كامل: إنشاء إشعار حد أدنى جديد (كل الأصناف اللي قدرت أنزّلها تحت الحد كان عندها إشعار النهاردة بالفعل فمنع التكرار اليومي اشتغل، بس ما شفتش إنشاء إشعار جديد من الصفر).
