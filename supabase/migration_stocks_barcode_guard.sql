-- ==============================================================================
-- CTC MASTER LEDGER - STOK BARKOD KORUMASI (2026-12-02)
-- ==============================================================================
-- stocks.barcode kolonu (text, NULL olabilir) canlıda zaten var; web sitesi
-- (ctcmarket) ve pazaryerleri barkodu bu kolondan okur.
--
-- Bu dosya:
--   1. retired_barcodes tablosunu açar: silinen stok kartlarının barkodları burada
--      kalır ve başka karta verilemez.
--   2. Stok kartı silinince barkodunu retired_barcodes'a yazan trigger'ı kurar.
--      Barkod başka bir kartta hâlâ duruyorsa (mükerrer kartın silinmesi) arşive
--      ALMAZ.
--   3. Kullanılmış (silinmiş ürüne ait) bir barkodun yeniden yazılmasını reddeden
--      trigger'ı kurar.
--   3b. Arşivde olup hâlâ canlı bir kartta duran barkodları arşivden çıkarır
--      (2026-12-02: mükerrer kartlar silinirken eski trigger 6 canlı barkodu
--      yanlışlıkla arşivledi). Önce tablo backup_retired_barcodes_20261202'ye
--      kopyalanır (RUNBOOK §8.1). Gerçekten silinmiş ürünlerin kayıtlarına dokunmaz.
--   4. Mükerrer barkod YOKSA barcode için kısmi tekil index açar. Mükerrer varsa
--      index'i atlar ve NOTICE ile listeler; mükerrerler giderildikten sonra bu
--      dosya tekrar çalıştırılır.
--
-- stocks tablosunda hiçbir satırı silmez veya değiştirmez. Yalnız 3b adımı
-- retired_barcodes'tan yanlış arşivlenmiş satırları siler. İdempotenttir.
-- Supabase Dashboard -> SQL Editor alanına yapıştırıp "RUN" ile çalıştırın.
-- ==============================================================================

-- 1. Kullanılmış barkod arşivi
create table if not exists public.retired_barcodes (
  barcode text primary key,
  stock_id uuid,
  stock_name text,
  retired_at timestamptz not null default now()
);

-- Okuma: aktif kullanıcılar. Yazma yalnız aşağıdaki security definer trigger'dan.
alter table public.retired_barcodes enable row level security;
drop policy if exists retired_barcodes_active_select on public.retired_barcodes;
create policy retired_barcodes_active_select on public.retired_barcodes
  for select to authenticated using (public.is_active_user());

-- 2. Silinen kartın barkodunu arşivle
create or replace function public.stocks_retire_barcode()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Aynı barkod başka kartta yaşıyorsa (mükerrer kart siliniyor) arşivleme:
  -- aksi halde canlı barkod "silinmiş ürün" sayılır.
  if old.barcode is not null and btrim(old.barcode) <> ''
     and not exists (
       select 1 from public.stocks s
       where s.id <> old.id and btrim(s.barcode) = btrim(old.barcode)
     ) then
    insert into public.retired_barcodes (barcode, stock_id, stock_name)
    values (btrim(old.barcode), old.id, old.name)
    on conflict (barcode) do nothing;
  end if;
  return old;
end;
$$;

drop trigger if exists trg_stocks_retire_barcode on public.stocks;
create trigger trg_stocks_retire_barcode
  after delete on public.stocks
  for each row execute function public.stocks_retire_barcode();

-- 3. Arşivdeki barkodun yeniden kullanılmasını engelle
create or replace function public.stocks_block_retired_barcode()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  old_name text;
begin
  if new.barcode is not null
     and (tg_op = 'INSERT' or new.barcode is distinct from old.barcode) then
    select stock_name into old_name from public.retired_barcodes where barcode = btrim(new.barcode);
    if found then
      raise exception 'Bu barkod silinmiş bir ürüne aitti (%), başka ürüne verilemez: %',
        coalesce(old_name, '?'), new.barcode
        using errcode = '23505';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_stocks_block_retired_barcode on public.stocks;
create trigger trg_stocks_block_retired_barcode
  before insert or update of barcode on public.stocks
  for each row execute function public.stocks_block_retired_barcode();

-- 3b. Yanlış arşivlenmiş (hâlâ canlı kartta duran) barkodları temizle
do $$
begin
  if to_regclass('public.backup_retired_barcodes_20261202') is null then
    create table public.backup_retired_barcodes_20261202 as table public.retired_barcodes;
    alter table public.backup_retired_barcodes_20261202 enable row level security;
  end if;
end $$;

delete from public.retired_barcodes r
where exists (
  select 1 from public.stocks s where btrim(s.barcode) = r.barcode
);

-- 4. Tekil index (yalnız mükerrer yoksa)
do $$
declare
  dup record;
  dup_count int;
begin
  select count(*) into dup_count from (
    select barcode from public.stocks
    where barcode is not null
    group by barcode having count(*) > 1
  ) d;

  if dup_count = 0 then
    create unique index if not exists stocks_barcode_unique
      on public.stocks (barcode) where barcode is not null;
    raise notice 'stocks_barcode_unique index hazır.';
  else
    raise notice '% mükerrer barkod var; tekil index ATLANDI. Mükerrerleri giderip dosyayı tekrar çalıştırın:', dup_count;
    for dup in
      select barcode, string_agg(name || ' (' || id || ')', ' | ') as cards
      from public.stocks
      where barcode is not null
      group by barcode having count(*) > 1
    loop
      raise notice '  % -> %', dup.barcode, dup.cards;
    end loop;
  end if;
end $$;

notify pgrst, 'reload schema';

-- 5. Doğrulama
select
  (select count(*) from public.retired_barcodes) as retired_count,
  (select count(*) from public.retired_barcodes r
     where exists (select 1 from public.stocks s where btrim(s.barcode) = r.barcode))
    as retired_but_live_count,
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'stocks_barcode_unique') as unique_index_exists,
  (select string_agg(tgname, ', ') from pg_trigger
     where tgrelid = 'public.stocks'::regclass and not tgisinternal) as stocks_triggers,
  position('barcode' in pg_get_functiondef('public.stocks_touch_web_updated_at'::regproc)) > 0
    as web_trigger_watches_barcode;
