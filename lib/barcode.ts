import { supabase } from '@/lib/supabase'

// EAN-8, UPC-A (12) ve EAN-13 kabul edilir.
const VALID_LENGTHS = [8, 12, 13]

export function normalizeBarcode(raw: string | null | undefined): string {
  return (raw || '').replace(/[\s-]/g, '')
}

function hasValidCheckDigit(code: string): boolean {
  const digits = code.split('').map(Number)
  const check = digits.pop() as number
  // Sağdan sola: kontrol hanesinin hemen solundaki hane ×3, sonraki ×1, ...
  const sum = digits.reverse().reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === check
}

/** Geçerliyse null, değilse Türkçe hata mesajı döner. Boş barkod geçerlidir. */
export function validateBarcode(code: string): string | null {
  if (!code) return null
  if (!/^\d+$/.test(code)) return 'Barkod yalnız rakamlardan oluşmalıdır.'
  if (!VALID_LENGTHS.includes(code.length)) {
    return `Barkod 13 (EAN-13), 12 (UPC) veya 8 (EAN-8) haneli olmalıdır; girilen ${code.length} hane.`
  }
  if (!hasValidCheckDigit(code)) return 'Barkodun kontrol hanesi hatalı; okutmayı veya yazımı kontrol edin.'
  return null
}

/**
 * Barkod başka bir kartta veya silinmiş bir üründe kullanılıyorsa uyarı mesajı döner.
 * retired_barcodes henüz kurulmadıysa (migration çalıştırılmadıysa) o kontrol atlanır.
 */
export async function findBarcodeConflict(code: string, excludeStockId?: string | null): Promise<string | null> {
  let query = supabase.from('stocks').select('id, name, warehouse_id').eq('barcode', code).limit(1)
  if (excludeStockId) query = query.neq('id', excludeStockId)
  const { data: used, error } = await query
  if (error) throw error
  if (used && used.length > 0) return `Bu barkod şu üründe kullanılıyor: ${used[0].name}`

  const { data: retired, error: retiredErr } = await supabase
    .from('retired_barcodes')
    .select('stock_name')
    .eq('barcode', code)
    .limit(1)
  if (retiredErr) {
    console.error('Silinmiş barkod kontrolü yapılamadı (retired_barcodes):', retiredErr)
    return null
  }
  if (retired && retired.length > 0) {
    return `Bu barkod silinmiş bir ürüne aitti (${retired[0].stock_name || 'adı bilinmiyor'}); başka ürüne verilemez.`
  }
  return null
}

/** Arama kutusu için: yazılan rakamlar barkodun içinde geçiyor mu. */
export function barcodeContains(stockBarcode: string | null | undefined, input: string): boolean {
  const code = normalizeBarcode(input)
  return code.length > 0 && /^\d+$/.test(code) && normalizeBarcode(stockBarcode).includes(code)
}

/** El okuyucu girişi: tam barkod eşleşmesi (normalize edilmiş). */
export function matchesBarcodeExactly(stockBarcode: string | null | undefined, input: string): boolean {
  const code = normalizeBarcode(input)
  return code.length > 0 && normalizeBarcode(stockBarcode) === code
}
