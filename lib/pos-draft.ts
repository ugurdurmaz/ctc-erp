export interface DraftRowLike {
  categoryId: string
  description?: string | null
  cash: number
  card: number
  isExternalExpense?: boolean
  transferId?: string | null
}

const EXPENSE_CATEGORY_ID = 'gider'

/** Giderler modülünden yansıyan satır: taslakta değil kaynağında yaşar, karşılaştırmaya girmez. */
function isExternalExpenseRow(row: DraftRowLike) {
  if (row.categoryId !== EXPENSE_CATEGORY_ID) return false
  const desc = row.description || ''
  return !!row.isExternalExpense || !!row.transferId?.startsWith('EXP-') || desc.includes('[EXP-') || desc.startsWith('Gider Ödemesi')
}

/**
 * Taslaktaki satırlar kayıtlı günden farklı mı? Elle girilen giderler (müşteri iadesi dahil)
 * de sayılır; aksi halde tek değişikliği gider olan taslak "aynı" sanılıp siliniyordu.
 */
export function draftRowsDiffer(draftRows: DraftRowLike[], savedRows: DraftRowLike[]) {
  const draft = draftRows.filter(r => !isExternalExpenseRow(r))
  const remaining = savedRows.filter(r => !isExternalExpenseRow(r))
  if (draft.length !== remaining.length) return true

  return draft.some(row => {
    const index = remaining.findIndex(saved =>
      saved.categoryId === row.categoryId &&
      (saved.description || '').trim() === (row.description || '').trim() &&
      Math.abs(saved.cash - row.cash) < 0.01 &&
      Math.abs(saved.card - row.card) < 0.01
    )
    if (index === -1) return true
    remaining.splice(index, 1)
    return false
  })
}
