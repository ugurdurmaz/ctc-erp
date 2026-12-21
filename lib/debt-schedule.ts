// Borçlar / Ödeme Takvimi hesap motoru (yan etkisiz). Ekran: app/debts/page.tsx, kurallar: HANDBOOK §6.9.
import { getExpensePeriodKey } from './expense-months'

export type DebtKind = 'loan' | 'card' | 'recurring'
export type OpenDebtKind = 'supplier' | 'overdraft'

export interface DebtItem {
  id: string
  kind: DebtKind
  dueDate: string
  title: string
  subtitle: string
  companyId: string | null
  amount: number
  currency: string
  amountTRY: number
  estimatedDate: boolean
  amountUnknown: boolean
  href: string
}

export interface OpenDebt {
  id: string
  kind: OpenDebtKind
  title: string
  subtitle: string
  companyId: string | null
  amount: number
  currency: string
  amountTRY: number
  href: string
}

export interface Rates { USD: number; EUR: number }

interface LoanInstallment { installment_no: number; due_date?: string; total_amount?: number; principal_amount?: number; interest_amount?: number; status?: string }
export interface LoanRow { id: string; bank_name: string; loan_name: string; company_id: string | null; currency?: string | null; status: string; installments_plan?: LoanInstallment[] | null }
export interface CardRow { id: string; name: string; cutoff_day?: number | null; due_day?: number | null; company_id: string | null }
export interface CardTxRow { card_id: string; tx_date: string; tx_type: string; amount: number }
export interface TemplateRow { id: string; title: string; company_id: string | null; category_id: string; amount: number; currency: string; due_day: number; note?: string; start_month?: string; skipped_months: string[]; created_at?: string }
export interface ExpenseRow { tx_date?: string | null; created_at?: string | null; description?: string | null; transfer_id?: string | null; company_id?: string | null; category_id?: string | null; amount: number }
export interface SupplierRow { id: string; company_name: string; balance: number; currency?: string | null; company_id: string | null }
export interface BankRow { id: string; bank_name: string; account_name?: string | null; balance: number; kmh_limit?: number | null; currency?: string | null; company_id: string | null }

export interface ScheduleInput {
  today: string
  rates: Rates
  loans: LoanRow[]
  cards: CardRow[]
  cardTxs: CardTxRow[]
  templates: TemplateRow[]
  expenses: ExpenseRow[]
  suppliers: SupplierRow[]
  banks: BankRow[]
}

// Türkiye'de kartın son ödeme günü hesap kesiminden en az 10 gün sonradır; kartta ayrı alan olmadığı için tahmindir.
export const CARD_DUE_OFFSET_DAYS = 10
export const SCHEDULE_MONTHS_AHEAD = 11
const PAST_TEMPLATE_MONTHS = 3
const EPS = 0.005

export function toISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function parseISO(s: string): Date {
  const [y, m, d] = s.substring(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function monthKeyOf(iso: string): string {
  return iso.substring(0, 7)
}

export function addMonths(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function clampedDay(monthKey: string, day: number): string {
  const [y, m] = monthKey.split('-').map(Number)
  const lastDay = new Date(y, m, 0).getDate()
  const safeDay = !day || day <= 0 || day > 31 ? lastDay : Math.min(day, lastDay)
  return `${monthKey}-${String(safeDay).padStart(2, '0')}`
}

function addDays(iso: string, days: number): string {
  const d = parseISO(iso)
  d.setDate(d.getDate() + days)
  return toISO(d)
}

export function toTRY(amount: number, currency: string | null | undefined, rates: Rates): number {
  const c = (currency || 'TRY').toUpperCase()
  if (c === 'USD') return amount * rates.USD
  if (c === 'EUR') return amount * rates.EUR
  return amount
}

function buildLoanItems(loans: LoanRow[], rates: Rates): DebtItem[] {
  const items: DebtItem[] = []
  for (const loan of loans) {
    if (loan.status !== 'active' || !Array.isArray(loan.installments_plan)) continue
    const total = loan.installments_plan.length
    for (const inst of loan.installments_plan) {
      if (inst.status === 'paid' || !inst.due_date) continue
      const amount = Number(inst.total_amount) || 0
      const currency = loan.currency || 'TRY'
      items.push({
        id: `loan_${loan.id}_${inst.installment_no}`,
        kind: 'loan',
        dueDate: inst.due_date.substring(0, 10),
        title: `${loan.bank_name} · ${loan.loan_name}`,
        subtitle: `Taksit ${inst.installment_no}/${total}`,
        companyId: loan.company_id,
        amount,
        currency,
        amountTRY: toTRY(amount, currency, rates),
        estimatedDate: false,
        amountUnknown: false,
        href: '/bank-loans',
      })
    }
  }
  return items
}

// Son ödeme günü tanımlıysa kesimden sonraki ilk o gün; değilse kesim + CARD_DUE_OFFSET_DAYS.
export function cardDueDateForCutoff(cutoffIso: string, dueDay?: number | null): string {
  if (!dueDay) return addDays(cutoffIso, CARD_DUE_OFFSET_DAYS)
  const cutoffMonth = monthKeyOf(cutoffIso)
  const sameMonth = clampedDay(cutoffMonth, dueDay)
  return sameMonth > cutoffIso ? sameMonth : clampedDay(addMonths(cutoffMonth, 1), dueDay)
}

function lastCutoffOnOrBefore(today: string, cutoffDay: number): string {
  const thisMonth = clampedDay(monthKeyOf(today), cutoffDay)
  return thisMonth <= today ? thisMonth : clampedDay(addMonths(monthKeyOf(today), -1), cutoffDay)
}

// ERP taksit bilgisini tutmaz; ekstre tutarı bilinemediği için kartın güncel borcu sıradaki son ödeme gününe yazılır.
// Son kesimden sonra hiç ödeme kaydı yoksa ve son ödeme günü geçtiyse kalem gecikmiş görünür.
function buildCardItems(cards: CardRow[], cardTxs: CardTxRow[], today: string): DebtItem[] {
  const items: DebtItem[] = []
  for (const card of cards) {
    const cutoffDay = card.cutoff_day || 1
    const lastCutoff = lastCutoffOnOrBefore(today, cutoffDay)
    const nextCutoff = clampedDay(addMonths(monthKeyOf(lastCutoff), 1), cutoffDay)
    const lastDue = cardDueDateForCutoff(lastCutoff, card.due_day)
    let totalDebt = 0
    let lastPaymentAfterCutoff: string | null = null
    for (const tx of cardTxs) {
      if (tx.card_id !== card.id) continue
      const isExpense = tx.tx_type === 'expense'
      totalDebt += isExpense ? Number(tx.amount) : -Number(tx.amount)
      if (!isExpense && tx.tx_date > lastCutoff && (!lastPaymentAfterCutoff || tx.tx_date > lastPaymentAfterCutoff)) lastPaymentAfterCutoff = tx.tx_date
    }
    if (totalDebt <= EPS) continue
    const awaitingPayment = !lastPaymentAfterCutoff
    const dueDate = awaitingPayment ? lastDue : cardDueDateForCutoff(nextCutoff, card.due_day)
    const subtitle = lastPaymentAfterCutoff
      ? `Son ekstre ödendi (${formatShort(lastPaymentAfterCutoff)}) · sonraki kesim ${formatShort(nextCutoff)}`
      : dueDate < today
        ? `${formatShort(lastCutoff)} kesimi için ödeme kaydı yok`
        : `Hesap kesimi ${formatShort(lastCutoff)} · ekstre tutarını bankadan teyit edin`
    items.push({
      id: `card_${card.id}`,
      kind: 'card',
      dueDate,
      title: `${card.name} · Kart Borcu`,
      subtitle,
      companyId: card.company_id,
      amount: totalDebt,
      currency: 'TRY',
      amountTRY: totalDebt,
      estimatedDate: true,
      amountUnknown: false,
      href: '/credit-cards',
    })
  }
  return items
}

function isTemplatePaid(tmpl: TemplateRow, monthKey: string, expenses: ExpenseRow[]): boolean {
  const title = tmpl.title.toLocaleLowerCase('tr-TR')
  return expenses.some(e => {
    const txDate = e.tx_date || e.created_at?.substring(0, 10)
    if (!txDate || getExpensePeriodKey(txDate, e.description) !== monthKey) return false
    if (e.transfer_id?.includes(tmpl.id)) return true
    if (e.description?.toLocaleLowerCase('tr-TR').includes(title)) return true
    return e.company_id === tmpl.company_id && Math.abs(e.amount - tmpl.amount) < 0.01
  })
}

function isTemplateActiveIn(tmpl: TemplateRow, monthKey: string): boolean {
  const startKey = tmpl.start_month?.substring(0, 7)
  if (startKey && startKey > monthKey) return false
  if (!startKey && tmpl.created_at && tmpl.created_at.substring(0, 7) > monthKey) return false
  return !tmpl.skipped_months.includes(monthKey)
}

function buildRecurringItems(templates: TemplateRow[], expenses: ExpenseRow[], today: string, rates: Rates): DebtItem[] {
  const items: DebtItem[] = []
  const currentMonth = monthKeyOf(today)
  for (let offset = -PAST_TEMPLATE_MONTHS; offset <= SCHEDULE_MONTHS_AHEAD; offset++) {
    const monthKey = addMonths(currentMonth, offset)
    for (const tmpl of templates) {
      if (!isTemplateActiveIn(tmpl, monthKey) || isTemplatePaid(tmpl, monthKey, expenses)) continue
      const amountUnknown = !(tmpl.amount > 0)
      items.push({
        id: `rec_${tmpl.id}_${monthKey}`,
        kind: 'recurring',
        dueDate: clampedDay(monthKey, tmpl.due_day),
        title: tmpl.title,
        subtitle: tmpl.note || 'Sabit gider',
        companyId: tmpl.company_id || null,
        amount: tmpl.amount,
        currency: tmpl.currency,
        amountTRY: amountUnknown ? 0 : toTRY(tmpl.amount, tmpl.currency, rates),
        estimatedDate: false,
        amountUnknown,
        href: '/expenses',
      })
    }
  }
  return items
}

function buildOpenDebts(suppliers: SupplierRow[], banks: BankRow[], rates: Rates): OpenDebt[] {
  const list: OpenDebt[] = []
  for (const s of suppliers) {
    const amount = Number(s.balance) || 0
    // Kuruş altı yuvarlama artıkları (örn. 0,01) borç sayılmaz.
    if (amount < 0.5) continue
    list.push({ id: `sup_${s.id}`, kind: 'supplier', title: s.company_name, subtitle: 'Tedarikçi cari bakiyesi', companyId: s.company_id, amount, currency: s.currency || 'TRY', amountTRY: toTRY(amount, s.currency, rates), href: '/suppliers' })
  }
  for (const b of banks) {
    const balance = Number(b.balance) || 0
    if (balance >= -EPS) continue
    const amount = -balance
    const limit = Number(b.kmh_limit) || 0
    const usage = limit > 0 ? ` · limit kullanımı %${Math.round((amount / limit) * 100)}` : ''
    list.push({ id: `kmh_${b.id}`, kind: 'overdraft', title: `${b.bank_name}${b.account_name ? ` · ${b.account_name}` : ''}`, subtitle: `KMH / ek hesap kullanımı${usage}`, companyId: b.company_id, amount, currency: b.currency || 'TRY', amountTRY: toTRY(amount, b.currency, rates), href: '/bank-accounts' })
  }
  return list.sort((a, b) => b.amountTRY - a.amountTRY)
}

export function buildDebtSchedule(input: ScheduleInput): { items: DebtItem[]; openDebts: OpenDebt[] } {
  const items = [
    ...buildLoanItems(input.loans, input.rates),
    ...buildCardItems(input.cards, input.cardTxs, input.today),
    ...buildRecurringItems(input.templates, input.expenses, input.today, input.rates),
  ].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || b.amountTRY - a.amountTRY)
  return { items, openDebts: buildOpenDebts(input.suppliers, input.banks, input.rates) }
}

const TR_MONTHS_SHORT = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']
export const TR_MONTHS_LONG = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
export const TR_WEEKDAYS_SHORT = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt']

export function formatShort(iso: string): string {
  const d = parseISO(iso)
  return `${d.getDate()} ${TR_MONTHS_SHORT[d.getMonth()]}`
}

export function monthLabel(monthKey: string, short = false): string {
  const [y, m] = monthKey.split('-').map(Number)
  return short ? `${TR_MONTHS_SHORT[m - 1]} ${String(y).slice(2)}` : `${TR_MONTHS_LONG[m - 1]} ${y}`
}

export function daysBetween(fromISO: string, toISO_: string): number {
  return Math.round((parseISO(toISO_).getTime() - parseISO(fromISO).getTime()) / 86400000)
}
