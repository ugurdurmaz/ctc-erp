type CompanyOwned = { company_id?: string | null }

// Gider başka merkezin (veya ortak) kartıyla ödendiyse "Merkeze Virman" mahsubu beklenir.
// Kendi kasası/bankası olmayan merkezin (örn. parası şahsi hesaplarda duran CTC Studio)
// virman yapacağı bir hesabı yoktur; bu giderler mahsup beklemez (2026-12-18).
export function needsCardSettlement(
  expenseCompanyId: string | null | undefined,
  card: CompanyOwned | null | undefined,
  banks: CompanyOwned[],
  cashes: CompanyOwned[]
): boolean {
  if (!expenseCompanyId || !card) return false
  const isCrossEntity = !card.company_id || card.company_id !== expenseCompanyId
  if (!isCrossEntity) return false
  const ownsAccount = banks.some(b => b.company_id === expenseCompanyId) || cashes.some(c => c.company_id === expenseCompanyId)
  return ownsAccount
}
