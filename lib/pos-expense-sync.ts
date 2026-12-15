import { supabase } from '@/lib/supabase'

type ExpenseSnapshot = {
  id: string
  tx_date: string
  description: string
  amount: number
  currency?: string | null
  exchange_rate?: number | null
  payment_source_type?: string | null
  payment_source_id?: string | null
  company_id?: string | null
  transfer_id?: string | null
}

type PosConfig = { targetCashId?: string; companyId?: string }

export type PosCopySyncResult = 'none' | 'updated' | 'deleted'

const TAG_REGEX = /\[(EXP-[^\]]+)\]/

const formatTr = (n: number) =>
  n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function readPosConfig(): PosConfig {
  try {
    return JSON.parse(localStorage.getItem('ctc_pos_config') || '{}') as PosConfig
  } catch {
    return {}
  }
}

// Mağaza ekranıyla aynı kural: ayarlardaki kasa, yoksa adı "mağaza" geçen kasa, yoksa ilk kasa.
async function resolveStoreCashId(config: PosConfig): Promise<string | null> {
  if (config.targetCashId) return config.targetCashId
  const { data } = await supabase.from('cash_registers').select('id, name')
  const found = data?.find(c => c.name.toLocaleLowerCase('tr-TR').includes('mağaza')) || data?.[0]
  return found?.id ?? null
}

// Mağaza ekranı bu gideri hâlâ gösterir mi? Göstermiyorsa kopya silinir (yetim kalmasın).
async function isVisibleInStore(next: ExpenseSnapshot, config: PosConfig): Promise<boolean> {
  const isRecurring = (next.transfer_id || '').startsWith('EXP-REC-')
  if (!isRecurring && config.companyId && next.company_id && next.company_id !== config.companyId) return false
  if (next.payment_source_type === 'cash') {
    const storeCashId = await resolveStoreCashId(config)
    return !!storeCashId && next.payment_source_id === storeCashId
  }
  return next.payment_source_type === 'card' || next.payment_source_type === 'bank'
}

function buildCopyFields(next: ExpenseSnapshot, tag: string) {
  const amountTry = Number(next.amount) * (next.currency && next.currency !== 'TRY' ? Number(next.exchange_rate) || 1 : 1)
  const type = next.payment_source_type
  const bankNote = type === 'bank' ? ` [Banka: ${formatTr(amountTry)} ₺]` : ''
  return {
    description: `${next.description.trim()}${bankNote} [${tag}]`,
    cost: amountTry,
    cash: type === 'cash' ? amountTry : 0,
    card: type === 'card' ? amountTry : 0,
    company_id: next.company_id ?? null,
  }
}

// Giderler'de düzenlenen bir giderin mağaza Z-raporu kopyasını (pos_transactions, [EXP-] etiketli) eşitler.
// Kopya P&L'de sayılmaz; yalnız mağaza ekranının kayıtlı hâli güncel kalsın diye tutulur.
export async function syncPosExpenseCopy(old: ExpenseSnapshot, next: ExpenseSnapshot): Promise<PosCopySyncResult> {
  const tags = Array.from(new Set([old.transfer_id, `EXP-${old.id}`].filter(Boolean) as string[]))
  const { data: copies, error } = await supabase
    .from('pos_transactions')
    .select('id, description')
    .eq('date', old.tx_date)
    .eq('category_id', 'gider')
    .or(tags.map(t => `description.like.%[${t}]%`).join(','))
  if (error) throw error
  if (!copies || copies.length === 0) return 'none'

  const config = readPosConfig()
  const keep = old.tx_date === next.tx_date && (await isVisibleInStore(next, config))
  const [first, ...extras] = copies
  const dropIds = keep ? extras.map(c => c.id) : copies.map(c => c.id)

  if (keep) {
    const tag = first.description?.match(TAG_REGEX)?.[1] || tags[0]
    const { error: updErr } = await supabase.from('pos_transactions').update(buildCopyFields(next, tag)).eq('id', first.id)
    if (updErr) throw updErr
  }
  if (dropIds.length > 0) {
    const { error: delErr } = await supabase.from('pos_transactions').delete().in('id', dropIds)
    if (delErr) throw delErr
  }
  return keep ? 'updated' : 'deleted'
}
