-- التقارير بتفرض أسماء الفهارس دي بـINDEXED BY. لو أي migration جاي
-- غيّر الاسم، الاستعلام بيرجع 500 "no query solution". الملف ده بيضمن
-- إن الأسماء موجودة فعلًا على أي قاعدة (بيكريت اللي ناقص بنفس الاسم).
CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales(created_at);
CREATE INDEX IF NOT EXISTS idx_returns_created_at ON returns(created_at);
CREATE INDEX IF NOT EXISTS idx_expenses_created_at ON expenses(created_at);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
