-- ==============================================================================
-- CTC MASTER LEDGER - STOK KARTI: MAĞAZA SATIŞ FİYATI + MARKA (2026-12-02)
-- ==============================================================================
-- stocks.retail_price : mağaza satış fiyatı, KDV dahil, her zaman TRY.
--                       USD karşılığı saklanmaz; ekranda güncel kurla hesaplanır.
-- stocks.brand        : marka (serbest metin). Stok kartında daha önce girilmiş
--                       markalar listeden seçilir.
--
-- Additive ve idempotent: yalnız NULL olabilen iki kolon ekler, mevcut satırlara
-- dokunmaz. web_updated_at tetikleyicisi bu kolonları izlemez (web fiyatı ayrı).
-- Supabase Dashboard -> SQL Editor alanına yapıştırıp "RUN" ile çalıştırın.
-- ==============================================================================

alter table public.stocks add column if not exists retail_price numeric;
alter table public.stocks add column if not exists brand text;

notify pgrst, 'reload schema';

-- Doğrulama: iki satır dönmeli
select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'stocks'
  and column_name in ('retail_price', 'brand')
order by column_name;
