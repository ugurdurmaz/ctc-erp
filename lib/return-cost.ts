export interface ReturnStockTx {
  stock_id?: string | null
  tx_date: string
  tx_type: string
  quantity: number
  unit_price: number
  currency?: string | null
  description?: string | null
}

export interface ReturnPosRow {
  date: string
  category_id: string
  description?: string | null
}

export interface ReturnedCost<T> {
  tx: T
  costTry: number
}

const RETURN_PATTERN = /^Müşteri Ürün İadesi \(POS-[^)]*\): (.+) \(\d+ ad\.\)/

export function isCustomerReturn(description?: string | null) {
  return RETURN_PATTERN.test(description || '')
}

/**
 * Stoğa dönen iadelerin satış maliyetinden düşülecek tutarı.
 * Birim maliyet, iadeden önceki son satışın kayıtlı maliyetidir; satış yoksa iade girişinin fiyatı.
 * Yalnız ödemesi mağaza gideri olarak yazılmış iadeler sayılır; ödemesi kâra girmeyen iade
 * (bankadan ödenen veya gün kaydı yapılmamış) maliyeti düşürülürse kâr haksız yere artardı.
 */
export function returnedCosts<T extends ReturnStockTx>(
  stockTxs: T[],
  posRows: ReturnPosRow[],
  toTry: (amount: number, currency: string) => number
): ReturnedCost<T>[] {
  const refundRows = posRows.filter(r => r.category_id === 'gider' && (r.description || '').startsWith('Müşteri İadesi'))
  const sales = stockTxs.filter(t => t.tx_type === 'out' && (t.description || '').startsWith('Mağaza Satışı'))
  const used = new Set<ReturnPosRow>()

  return stockTxs.flatMap(tx => {
    const name = tx.tx_type === 'in' ? RETURN_PATTERN.exec(tx.description || '')?.[1] : undefined
    if (!name) return []

    const day = tx.tx_date.substring(0, 10)
    const refund = refundRows.find(r => !used.has(r) && r.date.substring(0, 10) === day && (r.description || '').includes(name))
    if (!refund) return []
    used.add(refund)

    const candidates = sales.filter(s => s.stock_id === tx.stock_id && s.tx_date.substring(0, 10) <= day)
    const earlier = candidates.filter(s => s.tx_date.substring(0, 10) < day)
    const source = (earlier.length > 0 ? earlier : candidates)
      .reduce<T | null>((latest, s) => (!latest || s.tx_date > latest.tx_date ? s : latest), null) || tx

    return [{ tx, costTry: toTry(Number(tx.quantity) * Number(source.unit_price), source.currency || 'TRY') }]
  })
}
