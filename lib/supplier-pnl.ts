// Tedarikçi hareketlerinin P&L (kâr/zarar) kuralı — tahakkuk esası (2026-12-15, AUDIT C-25).
// - Tedarikçiye ödeme hiçbir zaman gider değildir (borç kapatmadır).
// - Stoklu detaylı fatura → ürün satılınca SMM (stock_transactions out); burada sayılmaz.
// - ipTV/cüzdan kredi alımı → abonelik satışında cost_price ile SMM; burada sayılmaz.
// - POS "Mağaza Hizmet Alımı" → POS satır maliyeti (pos_transactions.cost); burada sayılmaz.
// - Açılış/devir borcu → geçmiş dönem; sayılmaz.
// - Dış Servis / Fason borcu → teknik servis maliyeti (SMM), borç tarihinde.
// - Kalan stoksuz borçlar (baskı, çekim, nakliye…) → hizmet alımı gideri, borç tarihinde.

export type SupplierDebtLike = {
  description?: string | null
  tx_type: string
  is_detailed?: boolean | null
}

export type SupplierCostKind = 'outsourced_service' | 'service_purchase'

const OPENING_MARKERS = ['Açılış Bakiyesi / Devir', 'Dönem Başı Devir Borcu']
const WALLET_LOAD = / Kredi Alımı \(\d+ adet\)/
const POS_SERVICE_PREFIX = 'Mağaza Hizmet Alımı'
const OUTSOURCED_PREFIX = 'Dış Servis / Fason'

export function classifySupplierDebt(tx: SupplierDebtLike): SupplierCostKind | null {
  if (tx.tx_type !== 'debt' || tx.is_detailed) return null
  const desc = tx.description || ''
  if (OPENING_MARKERS.some(m => desc.includes(m))) return null
  if (WALLET_LOAD.test(desc) || desc.startsWith(POS_SERVICE_PREFIX)) return null
  return desc.startsWith(OUTSOURCED_PREFIX) ? 'outsourced_service' : 'service_purchase'
}

// Mağaza kasasından yapılan tedarikçi ödemesi POS gider listesine [SUPP-] etiketiyle düşer;
// kasa hesabı için gereklidir ama P&L gideri değildir.
export function isSupplierPaymentPosRow(description?: string | null): boolean {
  const desc = description || ''
  return desc.includes('[SUPP-') || desc.startsWith('Tedarikçi Ödemesi')
}

export const SUPPLIER_COST_LABEL: Record<SupplierCostKind, string> = {
  outsourced_service: 'Dış Servis / Fason Maliyeti',
  service_purchase: 'Tedarikçi Hizmet Alımı',
}
