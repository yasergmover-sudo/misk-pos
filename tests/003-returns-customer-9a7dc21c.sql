-- ربط المرتجع بعميل (يستخدم لما شاشة العملاء والآجل تتضاف).
-- عمود nullable بدون DEFAULT عشان أي مرتجع قديم يفضل شغال.
ALTER TABLE returns ADD COLUMN customer_id INTEGER;
