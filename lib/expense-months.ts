const TR_MONTHS = ['ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran', 'temmuz', 'ağustos', 'eylül', 'ekim', 'kasım', 'aralık']
const MONTH_LABEL_RE = new RegExp(`(${TR_MONTHS.join('|')})\\s+(\\d{4})`)
const MONTH_KEY_RE = /\b(\d{4})-(\d{2})\b/

// Açıklamada geçen dönemi "YYYY-MM" olarak döndürür ("BağKur Prim - Kasım 2026" → "2026-11").
export function getMentionedMonthKey(description?: string | null): string | null {
  const text = (description || '').toLocaleLowerCase('tr-TR')
  const label = text.match(MONTH_LABEL_RE)
  if (label) return `${label[2]}-${String(TR_MONTHS.indexOf(label[1]) + 1).padStart(2, '0')}`
  const key = text.match(MONTH_KEY_RE)
  return key ? `${key[1]}-${key[2]}` : null
}

// Ödemenin kapattığı dönem: açıklamada ay yazıyorsa o ay, yoksa ödeme tarihinin ayı.
// Böylece Kasım'da ödenen "Ekim" faturası Kasım borcunu da kapatmış sayılmaz.
export function getExpensePeriodKey(txDate: string, description?: string | null): string {
  return getMentionedMonthKey(description) ?? txDate.substring(0, 7)
}
