export type ExternalExpenseSource = {
  description: string;
  amount: number;
  paymentType: 'cash' | 'card' | 'bank';
};

export type ExternalExpenseCells = {
  description: string;
  cost: string;
  cash: string;
  card: string;
  bankAmount: string;
};

const BANK_LABEL = /\s*\[Banka:[^\]]*\]/g;

// Genel Giderler'den gelen satırın tutarı her açılışta canlı gider kaydından alınır.
// Kayıtlı pos_transactions satırı eski ödeme türünü (örn. banka → kart) taşıyabilir.
// Bu satırlar [EXP-] ile işaretli kaldığı için P&L, rapor ve kart/kasa senkronu onları çift saymaz.
// Bankadan ödenen tutar nakit/kart sütununa yazılmaz (kasa ve kart toplamlarını bozar); bankAmount ile ayrı gösterilir.
export function externalExpenseCells(
  ext: ExternalExpenseSource,
  format: (n: number) => string,
): ExternalExpenseCells {
  const amount = Number(ext.amount) || 0;
  const baseDesc = (ext.description || 'Gider Ödemesi').replace(BANK_LABEL, '').trim() || 'Gider Ödemesi';
  return {
    description: baseDesc,
    cost: format(amount),
    cash: ext.paymentType === 'cash' ? format(amount) : '',
    card: ext.paymentType === 'card' ? format(amount) : '',
    bankAmount: ext.paymentType === 'bank' ? format(amount) : '',
  };
}
