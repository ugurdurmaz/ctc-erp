-- Kredi kartı son ödeme günü (ayın günü, 1-31). NULL ise borç takvimi kesim + 10 gün varsayar.
alter table public.credit_cards add column if not exists due_day int
  check (due_day is null or (due_day between 1 and 31));
