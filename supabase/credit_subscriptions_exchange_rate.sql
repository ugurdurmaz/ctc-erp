-- 2026-12-24: Dövizli abonelikte satış günü kuru (1 birim döviz = ? ₺).
-- Kâr raporları bu kuru kullanır; NULL ise (TRY satışlar ve eski kayıtlar) davranış değişmez.
-- Geriye dönük uyumlu: yalnız kolon ekler, mevcut veriye dokunmaz.
ALTER TABLE public.credit_subscriptions ADD COLUMN IF NOT EXISTS exchange_rate numeric;
