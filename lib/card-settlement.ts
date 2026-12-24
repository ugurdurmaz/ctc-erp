type CompanyOwned = { company_id?: string | null }
type OwnedAccount = CompanyOwned & { currency?: string | null }

// Gider başka merkezin (veya ortak) kartıyla ödendiyse "Merkeze Virman" mahsubu beklenir.
// Kendi kasası/bankası olmayan merkezin (örn. parası şahsi hesaplarda duran CTC Studio)
// virman yapacağı bir hesabı yoktur; bu giderler mahsup beklemez (2026-12-18).
// Kart borcu ₺'dir: yalnız dövizli kasası olan merkez de mahsup beklemez (2026-12-24, Bulgaristan € kasası).
export function needsCardSettlement(
  expenseCompanyId: string | null | undefined,
  card: CompanyOwned | null | undefined,
  banks: OwnedAccount[],
  cashes: OwnedAccount[]
): boolean {
  if (!expenseCompanyId || !card) return false
  const isCrossEntity = !card.company_id || card.company_id !== expenseCompanyId
  if (!isCrossEntity) return false
  return [...banks, ...cashes].some(a => a.company_id === expenseCompanyId && (a.currency || 'TRY') === 'TRY')
}
