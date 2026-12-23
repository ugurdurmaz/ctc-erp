// Mağaza satırında stok kartındaki satış fiyatını (retail_price: KDV dahil ₺) yalnızca bilgi olarak gösterir.
// Sonuç hiçbir toplama, kayda veya kâr hesabına girmez.

export const PRICE_DEVIATION_LIMIT = 0.2

export type RetailPriceHint = {
  unitPrice: number
  quantity: number
  expected: number
  /** Girilen nakit + kart toplamı liste fiyatından sınırın üzerinde sapıyor. */
  isOff: boolean
}

export function retailPriceHint(
  retailPrice: number | string | null | undefined,
  quantity: number,
  collected: number,
): RetailPriceHint | null {
  const unitPrice = Number(retailPrice) || 0
  if (unitPrice <= 0) return null
  const qty = quantity > 0 ? quantity : 1
  const expected = Math.round(unitPrice * qty * 100) / 100
  const deviation = Math.abs(collected - expected) / expected
  return { unitPrice, quantity: qty, expected, isOff: collected > 0 && deviation > PRICE_DEVIATION_LIMIT + 1e-9 }
}

/** Dar tutar kutularına sığması için kuruş yoksa yazılmaz: 1250 → "1.250", 99.5 → "99,50". */
export function formatHintAmount(amount: number): string {
  const digits = Number.isInteger(amount) ? 0 : 2
  return amount.toLocaleString('tr-TR', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function retailPriceHintText(hint: RetailPriceHint): string {
  const unit = `${formatHintAmount(hint.unitPrice)} ₺`
  return hint.quantity === 1
    ? `Satış fiyatı: ${unit}`
    : `Satış fiyatı: ${unit} × ${formatHintAmount(hint.quantity)} = ${formatHintAmount(hint.expected)} ₺`
}
