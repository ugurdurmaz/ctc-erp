-- 2026-12-11: Stok kategorilerine 3. seviye ("Alt Grup").
-- Hiyerarşi: category > sub_category > sub_sub_category.
-- Tanımlar stock_categories'te 'SUB2::<kategori>::<alt kategori>::<alt grup>' adıyla tutulur.
-- Geriye dönük uyumlu: yalnız kolon ekler, mevcut veriye dokunmaz.
ALTER TABLE public.stocks ADD COLUMN IF NOT EXISTS sub_sub_category text;
