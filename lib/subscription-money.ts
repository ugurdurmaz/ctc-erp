export type SubscriptionCurrency = 'TRY' | 'USD' | 'EUR'
export type LiveRates = { USD: number; EUR: number }
type PricedSubscription = { currency?: string | null; exchange_rate?: number | string | null }

/** 1 birim satış dövizinin ₺ karşılığı: satışta sabitlenen kur, yoksa güncel kur. */
export function subscriptionRate(sub: PricedSubscription, live: LiveRates): number {
  if (sub.currency !== 'USD' && sub.currency !== 'EUR') return 1
  const pinned = Number(sub.exchange_rate)
  return pinned > 0 ? pinned : live[sub.currency]
}

/** € satışlar Bulgaristan işidir; ayrı şirket değil, CTC Studio içinde bir görünümdür (2026-12-24). */
export function isBulgariaSubscription(sub: { currency?: string | null }): boolean {
  return sub.currency === 'EUR'
}

/** Döviz veya kur düzeltilince kredinin ₺ maliyeti değişmez, yalnız yeni dövize çevrilir. */
export function reconvertCost(costPrice: number, oldRate: number, newRate: number): number {
  return (Number(costPrice) * oldRate) / newRate
}

/**
 * Silinen aboneliğin kredisi cüzdana kendi para biriminde döner.
 * Aksi halde € maliyet, ₺ havuzunda ₺ sanılır (12 € → 12 ₺).
 */
export function refundLot(costPrice: number, rate: number, walletCurrency: string, live: LiveRates) {
  const costTry = Number(costPrice) * rate
  const walletRate = walletCurrency === 'USD' ? live.USD : walletCurrency === 'EUR' ? live.EUR : 1
  const price = Math.round((costTry / walletRate) * 100) / 100
  return { qty: 1, price, currency: walletCurrency, exRate: walletRate }
}
