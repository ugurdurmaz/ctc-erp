'use client'

import { useEffect, useState, useMemo } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetch-all'
import { useAuth } from '@/lib/auth-context'
import { useCompany } from '@/lib/company-context'
import { formatMoney } from '@/lib/utils'
import { LayoutDashboard, CreditCard, Landmark, Wallet, ArrowUpRight, ArrowDownLeft, Package, TrendingUp, TrendingDown, ChevronDown, ChevronUp, Building, Home as HomeIcon, Filter, BarChart4, ArrowUpRightFromSquare, ArrowDownRightFromSquare, Sparkles, Activity, FileText, Scale, Users, User, Building2, Search, X, Lock, Wrench, Calendar, Clock, AlertTriangle, CheckCircle2, Zap, BadgePercent, ArrowRightLeft } from 'lucide-react'
import toast, { Toaster } from 'react-hot-toast'
import { logActivity } from '@/lib/audit'
import { getExpensePeriodKey } from '@/lib/expense-months'
import { isServiceTicketDebt, linkJobCosts, type JobCost, type JobSale } from '@/lib/job-profit'
import { returnedCosts } from '@/lib/return-cost'
import { classifySupplierDebt, isSupplierPaymentPosRow, SUPPLIER_COST_LABEL } from '@/lib/supplier-pnl'
import { needsCardSettlement } from '@/lib/card-settlement'
import { isBulgariaSubscription, subscriptionRate } from '@/lib/subscription-money'

function getLocalTodayISO() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

type ExchangeRates = { USD: number | null, EUR: number | null }

type BankDetail = { id: string; bank_name: string; account_name: string; balance: number; currency: any; company_id: string | null }
type CashDetail = { id: string; name: string; balance: number; currency: any; company_id: string | null }
type CardDetail = { id: string; name: string; current_debt: number; card_limit: number; company_id: string | null; cutoff_day?: number }
type CardTx = { id: string; card_id: string; company_id?: string | null; tx_date: string; description?: string; tx_type: string; amount: number; transfer_id?: string | null }
type LoanDetail = { id: string; loan_name: string; bank_name: string; principal_amount: number; remaining_principal: number; monthly_installment: number; currency?: string; company_id: string | null; status: string; installments_plan: any[] }
type CustomerDetail = { id: string; name: string; balance: number; currency: string }
type SupplierDetail = { id: string; company_name: string; balance: number; currency: string }
type RawStock = { id?: string; name?: string; quantity: number; unit_price: number; vat_rate: number; currency: string; warehouse_id: string }
type Warehouse = { id: string; name: string; company_id: string | null }
type ExpenseTransaction = { id: string; amount: number; currency?: string; exchange_rate: number; company_id: string | null; tx_date: string; description?: string; created_at: string; transfer_id?: string | null; category_id?: string | null; payment_source_type?: string | null; payment_source_id?: string | null; category?: any }
type Company = { id: string; name: string; is_personal: boolean }

type CustTx = { id: string; tx_date: string; description: string; customer_id: string; tx_type: string; amount: number; currency?: string; exchange_rate: number; company_id: string | null; invoice_lines?: any[]; created_at: string }
type SuppTx = { id: string; tx_date: string; description: string; supplier_id: string; tx_type: string; amount: number; currency?: string; exchange_rate: number; company_id: string | null; created_at: string; is_detailed?: boolean | null }
type StockTx = { id?: string; stock_id?: string | null; tx_date: string; tx_type: string; quantity: number; unit_price: number; currency: string; vat_rate?: number; description?: string; company_id: string | null }
type SubTx = { id?: string; username?: string; full_name?: string; reference_note?: string; start_date: string; cost_price: number; sale_price: number; currency: string; exchange_rate?: number | null; company_id: string | null }
type PosTx = { id: string; date: string; category_id: string; cash: number; card: number; cost: number; stock_id: string | null; company_id: string | null; description?: string | null }
type TechTicket = { id: string; ticket_no: string; brand_model: string; customer_name: string; status: string; total_cost: number; parts_cost: number; labor_cost: number; payment_method?: string | null; delivered_at: string | null; company_id: string | null; created_at: string }

type TimelineItem = {
  id: string
  date: string
  sortDate: Date
  module: 'customer' | 'supplier' | 'expense' | 'technical-service'
  description: string
  amountTry: number
  type: 'in' | 'out' | 'expense' | 'debt'
  companyId: string | null
}

type RecurringTemplate = {
  id: string
  title: string
  company_id: string
  category_id?: string
  amount: number
  currency: 'TRY' | 'USD' | 'EUR'
  due_day: number
  default_source_type?: 'card' | 'bank' | 'cash'
  default_source_id?: string
  note?: string
  start_month?: string
  skipped_months?: string[]
  created_at?: string
}

function formatDateTR(dateStr: string) {
  if (!dateStr) return ''
  if (dateStr.includes('-')) {
    const parts = dateStr.split('-')
    if (parts.length === 3) return `${parts[2]}.${parts[1]}.${parts[0]}`
  }
  return dateStr
}

export default function Home() {
  const { profile, isAdmin } = useAuth()
  const {
    selectedCompanyId: globalCompanyId,
    setSelectedCompanyId: setGlobalCompanyId,
    matchesCompany,
    selectedCompanyIds
  } = useCompany()

  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(
    globalCompanyId && globalCompanyId !== 'multiple' ? globalCompanyId : 'all'
  )

  // Üst bardaki küresel merkez seçimi (TopBar) değiştiğinde Genel Durum sayfasını senkronize et
  useEffect(() => {
    if (globalCompanyId && globalCompanyId !== 'multiple') {
      setSelectedCompanyId(globalCompanyId)
    } else if (globalCompanyId === 'all') {
      setSelectedCompanyId('all')
    } else if (globalCompanyId === 'multiple') {
      setSelectedCompanyId('multiple')
    }
  }, [globalCompanyId])

  // Şirket kısıtlaması olan personel için otomatik şirket kilidi
  useEffect(() => {
    if (!isAdmin && profile?.allowed_companies && profile.allowed_companies.length > 0) {
      if (selectedCompanyId === 'all' || selectedCompanyId === 'common' || !profile.allowed_companies.includes(selectedCompanyId)) {
        setSelectedCompanyId(profile.allowed_companies[0])
      }
    }
  }, [isAdmin, profile?.allowed_companies, selectedCompanyId])

  const [rawStocks, setRawStocks] = useState<RawStock[]>([])
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  
  const [banks, setBanks] = useState<BankDetail[]>([])
  const [cashes, setCashes] = useState<CashDetail[]>([])
  const [cards, setCards] = useState<CardDetail[]>([])
  const [bankCommTxs, setBankCommTxs] = useState<any[]>([])
  const [bankInterestTxs, setBankInterestTxs] = useState<any[]>([])
  
  const [customers, setCustomers] = useState<CustomerDetail[]>([])
  const [customerTxs, setCustomerTxs] = useState<CustTx[]>([])
  
  const [suppliers, setSuppliers] = useState<SupplierDetail[]>([])
  const [supplierTxs, setSupplierTxs] = useState<SuppTx[]>([])
  
  const [expenses, setExpenses] = useState<ExpenseTransaction[]>([])
  const [companies, setCompanies] = useState<Company[]>([])

  const [stockTxs, setStockTxs] = useState<StockTx[]>([])
  const [subscriptions, setSubscriptions] = useState<SubTx[]>([])
  const [posTxs, setPosTxs] = useState<PosTx[]>([])
  const [techTickets, setTechTickets] = useState<TechTicket[]>([])

  const [openSections, setOpenSections] = useState<{ [key: string]: boolean }>({
    bank: false, cash: false, card: false, loan: false, customer: false, supplier: false, stock: false, comm: false, pers: false
  })

  // Banka Kredileri State
  const [loans, setLoans] = useState<LoanDetail[]>([])

  // Kâr / Zarar (P&L) ve Performans Analizi Periyodu
  const [pnlPeriod, setPnlPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily')
  const [hoveredChartPointKey, setHoveredChartPointKey] = useState<string | null>(null)
  const [hoveredChartMetric, setHoveredChartMetric] = useState<'revenue' | 'cost' | 'expense' | 'posProfit' | 'subProfit' | 'jobProfit' | 'interest' | null>(null)

  // Ana Analiz Sekmesi: 'pnl' (Kâr/Zarar) | 'stock' (Depo & Stok Değer Analizi)
  const [analyticsTab, setAnalyticsTab] = useState<'pnl' | 'stock'>('pnl')
  const [selectedStockWhId, setSelectedStockWhId] = useState<string>('all')

  // Cari Borç & Alacak Dağılımı ve Geçmiş Dönem Kıyaslama State'leri
  const [cariTab, setCariTab] = useState<'payables' | 'receivables'>('payables')
  const [cariPeriod, setCariPeriod] = useState<'month' | '30days'>('month')
  const [cariSearch, setCariSearch] = useState<string>('')

  // Sabit Gider Şablonları ve Vadeler State'leri
  const [recurringTemplates, setRecurringTemplates] = useState<RecurringTemplate[]>([])
  const [cardTxs, setCardTxs] = useState<CardTx[]>([])
  const [duesTypeFilter, setDuesTypeFilter] = useState<'all' | 'loan' | 'recurring' | 'settlement'>('all')

  // Ortak Kart Mahsup Virman Modalı State'leri
  const [settleModalOpen, setSettleModalOpen] = useState(false)
  const [settlingItem, setSettlingItem] = useState<any | null>(null)
  const [settleSourceType, setSettleSourceType] = useState<'cash' | 'bank'>('cash')
  const [settleSourceId, setSettleSourceId] = useState<string>('')
  const [settleTargetMode, setSettleTargetMode] = useState<'card' | 'personal'>('card')
  const [settleTargetType, setSettleTargetType] = useState<'bank' | 'cash'>('bank')
  const [settleTargetId, setSettleTargetId] = useState<string>('')
  const [settledTransferKeys, setSettledTransferKeys] = useState<Set<string>>(new Set())
  const [settleDate, setSettleDate] = useState<string>(getLocalTodayISO())
  const [settleLoading, setSettleLoading] = useState(false)

  // Alt Alan Son İşlemler Arama & Filtre State'leri
  const [recentSearch, setRecentSearch] = useState<string>('')
  const [recentModuleFilter, setRecentModuleFilter] = useState<'all' | 'customer' | 'supplier' | 'expense' | 'technical-service'>('all')

  const [rates, setRates] = useState<ExchangeRates>({ USD: null, EUR: null })
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetchExchangeRates()
    fetchDashboardData()
  }, [])

  async function fetchExchangeRates() {
    try {
      const res = await fetch('https://open.er-api.com/v6/latest/USD', { cache: 'no-store' })
      const data = await res.json()
      if (data && data.rates) {
        const usdToTry = data.rates.TRY
        const eurToTry = usdToTry / data.rates.EUR
        setRates({ USD: Number(usdToTry.toFixed(4)), EUR: Number(eurToTry.toFixed(4)) })
      }
    } catch (err) {
      setRates({ USD: 34.25, EUR: 37.80 })
    }
  }

  async function fetchDashboardData() {
    try {
      const { data: custData } = await supabase.from('customers').select('id, name, balance, currency')
      setCustomers(custData || [])

      const { data: custTxData } = await fetchAllRows((from, to) => supabase.from('customer_transactions').select('id, tx_date, description, customer_id, tx_type, amount, currency, exchange_rate, company_id, invoice_lines, created_at').order('id').range(from, to))
      setCustomerTxs(custTxData || [])

      const { data: suppData } = await supabase.from('suppliers').select('id, company_name, balance, currency')
      setSuppliers(suppData || [])

      const { data: suppTxData } = await fetchAllRows((from, to) => supabase.from('supplier_transactions').select('id, tx_date, description, supplier_id, tx_type, amount, currency, exchange_rate, company_id, created_at, is_detailed').order('id').range(from, to))
      setSupplierTxs(suppTxData || [])

      const { data: bankData } = await supabase.from('bank_accounts').select('id, bank_name, account_name, balance, currency, company_id')
      setBanks(bankData || [])

      const { data: bCommData } = await supabase.from('bank_transactions')
        .select('id, amount, currency, exchange_rate, company_id, tx_date, description, created_at, transfer_id')
        .eq('tx_type', 'out')
        .ilike('description', '%POS Komisyon%')
      setBankCommTxs(bCommData || [])

      const { data: bInterestData } = await supabase.from('bank_transactions')
        .select('id, amount, currency, exchange_rate, company_id, tx_date, description, created_at, bank_account_id')
        .eq('tx_type', 'in')
        .ilike('description', '%faiz%')
      setBankInterestTxs(bInterestData || [])

      const { data: cashData } = await supabase.from('cash_registers').select('id, name, balance, currency, company_id')
      setCashes(cashData || [])

      const { data: cardData } = await supabase.from('credit_cards').select('id, name, current_debt, card_limit, company_id, cutoff_day')
      setCards(cardData || [])

      const { data: cTxData } = await fetchAllRows((from, to) => supabase.from('card_transactions').select('id, card_id, company_id, tx_date, description, tx_type, amount').order('id').range(from, to))
      setCardTxs(cTxData || [])

      const { data: settleBankData } = await supabase.from('bank_transactions').select('transfer_id').ilike('transfer_id', 'EXP-SETTLE-%')
      const { data: settleCashData } = await supabase.from('cash_transactions').select('transfer_id').ilike('transfer_id', 'EXP-SETTLE-%')
      const sKeys = new Set<string>()
      settleBankData?.forEach(b => { if (b.transfer_id) sKeys.add(b.transfer_id) })
      settleCashData?.forEach(c => { if (c.transfer_id) sKeys.add(c.transfer_id) })
      setSettledTransferKeys(sKeys)

      try {
        const { data: loanData, error: loanErr } = await supabase.from('bank_loans').select('id, loan_name, bank_name, principal_amount, remaining_principal, monthly_installment, currency, company_id, status, installments_plan')
        if (!loanErr && loanData) {
          setLoans(loanData)
        } else {
          const cached = typeof window !== 'undefined' ? localStorage.getItem('ctc_bank_loans_cache') : null
          if (cached) setLoans(JSON.parse(cached))
        }
      } catch (e) {
        const cached = typeof window !== 'undefined' ? localStorage.getItem('ctc_bank_loans_cache') : null
        if (cached) setLoans(JSON.parse(cached))
      }

      const { data: whData } = await supabase.from('warehouses').select('id, name, company_id')
      setWarehouses(whData || [])

      const { data: stockData } = await fetchAllRows((from, to) => supabase.from('stocks').select('id, name, quantity, unit_price, vat_rate, currency, warehouse_id').order('id').range(from, to))
      setRawStocks(stockData || [])

      const { data: expData } = await fetchAllRows((from, to) => supabase.from('expense_transactions').select('id, amount, currency, exchange_rate, company_id, tx_date, description, created_at, transfer_id, category_id, payment_source_type, payment_source_id, category:expense_categories(name)').order('id').range(from, to))
      setExpenses(expData || [])

      const { data: compData } = await supabase.from('companies').select('id, name, is_personal')
      setCompanies(compData || [])

      const { data: stxData } = await fetchAllRows((from, to) => supabase.from('stock_transactions').select('id, stock_id, tx_date, tx_type, quantity, unit_price, currency, vat_rate, description, company_id').order('id').range(from, to))
      setStockTxs(stxData || [])

      const { data: subData } = await supabase.from('credit_subscriptions').select('id, username, full_name, reference_note, start_date, cost_price, sale_price, currency, exchange_rate, company_id')
      setSubscriptions(subData || [])

      const { data: posData } = await fetchAllRows((from, to) => supabase.from('pos_transactions').select('id, date, category_id, cash, card, cost, stock_id, company_id, description').order('id').range(from, to))
      setPosTxs(posData || [])

      const { data: srvData } = await fetchAllRows((from, to) => supabase.from('technical_service_tickets').select('id, ticket_no, brand_model, customer_name, status, total_cost, parts_cost, labor_cost, payment_method, delivered_at, company_id, created_at').order('id').range(from, to))
      setTechTickets(srvData || [])

      // Sabit Gider Şablonlarını expense_categories'den çekme
      const { data: catData } = await supabase.from('expense_categories').select('id, name, created_at')
      const tmpls: RecurringTemplate[] = []
      catData?.forEach(c => {
        if (c.name.startsWith('REC_TEMPLATE::')) {
          try {
            const parsed = JSON.parse(c.name.slice(14))
            tmpls.push({
              id: c.id,
              title: parsed.title || 'Sabit Gider',
              company_id: parsed.company_id || '',
              category_id: parsed.category_id || '',
              amount: Number(parsed.amount) || 0,
              currency: parsed.currency || 'TRY',
              due_day: parsed.due_day !== undefined && parsed.due_day !== null ? Number(parsed.due_day) : 1,
              default_source_type: parsed.default_source_type,
              default_source_id: parsed.default_source_id,
              note: parsed.note || '',
              start_month: parsed.start_month,
              skipped_months: Array.isArray(parsed.skipped_months) ? parsed.skipped_months : [],
              created_at: c.created_at
            })
          } catch (e) {
            // yoksay
          }
        }
      })
      setRecurringTemplates(tmpls)

    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  // --- MUTLAK BAKİYE HESAPLAMA YARDIMCILARI ---
  async function recalculateAbsoluteCashBalance(cashId: string) {
    const { data: txs } = await supabase.from('cash_transactions').select('amount, tx_type').eq('cash_register_id', cashId)
    let absoluteBal = 0
    txs?.forEach(t => { absoluteBal += t.tx_type === 'in' ? Number(t.amount) : -Number(t.amount) })
    await supabase.from('cash_registers').update({ balance: absoluteBal }).eq('id', cashId)
  }

  async function recalculateAbsoluteBankBalance(bankId: string) {
    const { data: txs } = await supabase.from('bank_transactions').select('amount, tx_type, status').eq('bank_account_id', bankId)
    let absoluteBal = 0
    txs?.forEach(t => {
      if (t.status === 'completed') {
        absoluteBal += t.tx_type === 'in' ? Number(t.amount) : -Number(t.amount)
      }
    })
    await supabase.from('bank_accounts').update({ balance: absoluteBal }).eq('id', bankId)
  }

  async function recalculateAbsoluteCardDebt(cardId: string) {
    const { data: txs } = await supabase.from('card_transactions').select('amount, tx_type').eq('card_id', cardId)
    let absoluteDebt = 0
    txs?.forEach(t => {
      if (t.tx_type === 'expense') absoluteDebt += Number(t.amount)
      else absoluteDebt -= Number(t.amount)
    })
    await supabase.from('credit_cards').update({ current_debt: absoluteDebt }).eq('id', cardId)
  }

  function openSettlementModal(item: any) {
    setSettlingItem(item)
    setSettleTargetMode('card')
    setSettleTargetType('bank')

    const personalBanks = banks.filter(b => !b.company_id || companies.find(c => c.id === b.company_id)?.is_personal)
    setSettleTargetId(personalBanks[0]?.id || '')

    const companyCashes = cashes.filter(c => c.company_id === item.companyId)
    const companyBanks = banks.filter(b => b.company_id === item.companyId)
    if (companyCashes.length > 0) {
      setSettleSourceType('cash')
      setSettleSourceId(companyCashes[0].id)
    } else if (companyBanks.length > 0) {
      setSettleSourceType('bank')
      setSettleSourceId(companyBanks[0].id)
    } else {
      setSettleSourceType('cash')
      setSettleSourceId('')
    }
    setSettleDate(getLocalTodayISO())
    setSettleModalOpen(true)
  }

  async function handleExecuteSettlement(e: React.FormEvent) {
    e.preventDefault()
    if (!settlingItem || !settleSourceId) {
      toast.error('Lütfen ödemenin çıkacağı kasa veya bankayı seçin.')
      return
    }
    if (settleTargetMode === 'personal' && !settleTargetId) {
      toast.error('Lütfen iadenin yatırılacağı şahsi hesap veya kasayı seçin.')
      return
    }
    setSettleLoading(true)
    try {
      const trfId = `EXP-SETTLE-${settlingItem.expenseId}`
      const finalCompId = settlingItem.companyId
      const amount = settlingItem.amount
      const curr = settlingItem.currency || 'TRY'
      const compName = companies.find(c => c.id === finalCompId)?.name || 'Şirket'

      // 1. Kasa veya Bankadan Para Çıkışı (is_transfer: true, kâr/zarara etki etmez!)
      const sourceDesc = settleTargetMode === 'personal'
        ? `[Mahsup İadesi] ${settlingItem.title} - Şahsi hesaba aktarıldı`
        : `Ortak Karta Mahsup Virmanı: ${settlingItem.title}`

      if (settleSourceType === 'cash') {
        const cashPayload = {
          cash_register_id: settleSourceId,
          company_id: finalCompId,
          tx_date: settleDate,
          description: sourceDesc,
          amount,
          currency: curr,
          exchange_rate: 1,
          is_transfer: true,
          transfer_id: trfId,
          tx_type: 'out'
        }
        const { error: cErr } = await supabase.from('cash_transactions').insert([cashPayload])
        if (cErr) throw cErr
        await recalculateAbsoluteCashBalance(settleSourceId)
      } else {
        const bankPayload = {
          bank_account_id: settleSourceId,
          company_id: finalCompId,
          tx_date: settleDate,
          description: sourceDesc,
          amount,
          currency: curr,
          exchange_rate: 1,
          is_transfer: true,
          transfer_id: trfId,
          status: 'completed',
          tx_type: 'out'
        }
        const { error: bErr } = await supabase.from('bank_transactions').insert([bankPayload])
        if (bErr) throw bErr
        await recalculateAbsoluteBankBalance(settleSourceId)
      }

      // 2. Hedef İşlem: Kredi Kartı mı yoksa Şahsi Hesap mı?
      if (settleTargetMode === 'card') {
        const cardPayload = {
          card_id: settlingItem.cardId,
          company_id: finalCompId,
          tx_date: settleDate,
          description: `Şirket Mahsup Ödemesi [${compName}] - ${settlingItem.title} [${trfId}]`,
          amount,
          tx_type: 'payment'
        }
        const { error: cardErr } = await supabase.from('card_transactions').insert([cardPayload])
        if (cardErr) throw cardErr
        await recalculateAbsoluteCardDebt(settlingItem.cardId)

        await logActivity(
          'card_tx', 
          'INSERT', 
          `Ortak Karta Mahsup Ödemesi: ${settlingItem.title} (${amount} ${curr})`, 
          settlingItem.cardId, 
          amount, 
          curr, 
          null, 
          cardPayload, 
          finalCompId
        )
        toast.success('Mahsup virmanı başarıyla gerçekleştirildi. Şirket nakdinden düşüldü ve kart borcu kapatıldı.')
      } else {
        const personalComp = companies.find(c => c.is_personal)
        const personalCompId = personalComp?.id || null
        const targetDesc = `[Mahsup İadesi Geldi] ${compName} tarafından gider iadesi (${settlingItem.title})`

        if (settleTargetType === 'cash') {
          const inPayload = {
            cash_register_id: settleTargetId,
            company_id: personalCompId,
            tx_date: settleDate,
            description: targetDesc,
            amount,
            currency: curr,
            exchange_rate: 1,
            is_transfer: true,
            transfer_id: trfId,
            tx_type: 'in'
          }
          const { error: inErr } = await supabase.from('cash_transactions').insert([inPayload])
          if (inErr) throw inErr
          await recalculateAbsoluteCashBalance(settleTargetId)
        } else {
          const inPayload = {
            bank_account_id: settleTargetId,
            company_id: personalCompId,
            tx_date: settleDate,
            description: targetDesc,
            amount,
            currency: curr,
            exchange_rate: 1,
            is_transfer: true,
            transfer_id: trfId,
            status: 'completed',
            tx_type: 'in'
          }
          const { error: inErr } = await supabase.from('bank_transactions').insert([inPayload])
          if (inErr) throw inErr
          await recalculateAbsoluteBankBalance(settleTargetId)
        }

        await logActivity(
          'financial_action',
          'CREATE',
          `Şahsi Hesaba Mahsup İadesi: ${compName} -> Şahsi Hesap (${amount} ${curr})`,
          settlingItem.expenseId,
          amount,
          curr,
          null,
          { source_type: settleSourceType, source_id: settleSourceId, target_type: settleTargetType, target_id: settleTargetId },
          finalCompId
        )
        toast.success('Mahsup iadesi başarıyla tamamlandı. Şirket nakdinden düşüldü ve şahsi hesabınıza aktarıldı (kart borcuna mükerrer ödeme yapılmadı).')
      }

      setSettleModalOpen(false)
      fetchDashboardData()
    } catch (err: any) {
      toast.error('İşlem başarısız: ' + err.message)
    } finally {
      setSettleLoading(false)
    }
  }

  const toggleSection = (section: string) => { setOpenSections(prev => ({ ...prev, [section]: !prev[section] })) }

  const getTryEquivalent = (amount: number, curr: string) => {
    if (curr === 'USD') return amount * (rates.USD || 34.25)
    if (curr === 'EUR') return amount * (rates.EUR || 37.80)
    return amount
  }

  const isRestricted = !isAdmin && profile?.allowed_companies && profile.allowed_companies.length > 0;

  // Şirket bazlı filtreleme fonksiyonu (İzolasyon koruması)
  const effectiveCompanyId = isRestricted
    ? (profile.allowed_companies!.includes(selectedCompanyId) ? selectedCompanyId : profile.allowed_companies![0])
    : selectedCompanyId;

  const isMatch = (compId: string | null) => {
    // Personelin şirket kısıtlaması varsa yalnızca o şirketin kayıtları eşleşir
    if (isRestricted) {
      if (!compId) return false; // Ortak / sahipsiz veriler gizlenir
      if (!profile.allowed_companies!.includes(compId)) return false; // Yetkisiz şirket verileri gizlenir
      return compId === effectiveCompanyId;
    }

    if (effectiveCompanyId === 'multiple') {
      return matchesCompany(compId, true);
    }
    if (effectiveCompanyId === 'all') return true;
    if (effectiveCompanyId === 'common') return compId === null;
    return compId === effectiveCompanyId;
  }

  // Personelin yetkili olduğu şirketler listesi
  const visibleCompanies = useMemo(() => {
    if (isRestricted) {
      return companies.filter(c => profile.allowed_companies!.includes(c.id))
    }
    return companies
  }, [companies, isRestricted, profile?.allowed_companies])

  const filteredBanks = banks.filter(b => isMatch(b.company_id))
  const filteredCashes = cashes.filter(c => isMatch(c.company_id))
  const filteredCards = cards.filter(c => isMatch(c.company_id))
  const filteredWarehouses = warehouses.filter(w => isMatch(w.company_id))
  const validWhIds = filteredWarehouses.map(w => w.id)
  const filteredStocks = rawStocks.filter(s => validWhIds.includes(s.warehouse_id))
  const filteredExpenses = expenses.filter(e => isMatch(e.company_id))

  useEffect(() => {
    if (selectedStockWhId !== 'all' && !filteredWarehouses.some(w => w.id === selectedStockWhId)) {
      setSelectedStockWhId('all')
    }
  }, [filteredWarehouses, selectedStockWhId])

  const activeCustomers = (!isRestricted && effectiveCompanyId === 'all') 
    ? customers.filter(c => Math.abs(c.balance) > 0.01)
    : customers.map(c => {
        const custCurr = c.currency || 'TRY'
        const custRate = custCurr === 'USD' ? (rates.USD || 34.25) : custCurr === 'EUR' ? (rates.EUR || 37.80) : 1
        const bal = customerTxs.filter(t => t.customer_id === c.id && isMatch(t.company_id))
          .reduce((acc, t) => {
            let val = Number(t.amount || 0)
            const txRate = Number(t.exchange_rate) || 1
            const txCurr = t.currency || 'TRY'
            if (custCurr === 'USD') {
              if (txCurr === 'TRY') val = val / (txRate || custRate)
              else if (txCurr === 'EUR') val = (val * (txRate || rates.EUR || 37.80)) / custRate
            } else if (custCurr === 'EUR') {
              if (txCurr === 'TRY') val = val / (txRate || custRate)
              else if (txCurr === 'USD') val = (val * (txRate || rates.USD || 34.25)) / custRate
            } else {
              if (txCurr !== 'TRY') val = val * txRate
            }
            return t.tx_type === 'debt' ? acc + val : acc - val
          }, 0)
        return { ...c, balance: bal }
      }).filter(c => Math.abs(c.balance) > 0.01)

  const activeSuppliers = (!isRestricted && effectiveCompanyId === 'all')
    ? suppliers.filter(s => Math.abs(s.balance) > 0.01)
    : suppliers.map(s => {
        const suppCurr = s.currency || 'TRY'
        const suppRate = suppCurr === 'USD' ? (rates.USD || 34.25) : suppCurr === 'EUR' ? (rates.EUR || 37.80) : 1
        const bal = supplierTxs.filter(t => t.supplier_id === s.id && isMatch(t.company_id))
          .reduce((acc, t) => {
            let val = Number(t.amount || 0)
            const txRate = Number(t.exchange_rate) || 1
            const txCurr = t.currency || 'TRY'
            if (suppCurr === 'USD') {
              if (txCurr === 'TRY') val = val / (txRate || suppRate)
              else if (txCurr === 'EUR') val = (val * (txRate || rates.EUR || 37.80)) / suppRate
            } else if (suppCurr === 'EUR') {
              if (txCurr === 'TRY') val = val / (txRate || suppRate)
              else if (txCurr === 'USD') val = (val * (txRate || rates.USD || 34.25)) / suppRate
            } else {
              if (txCurr !== 'TRY') val = val * txRate
            }
            return t.tx_type === 'debt' ? acc + val : acc - val
          }, 0)
        return { ...s, balance: bal }
      }).filter(s => Math.abs(s.balance) > 0.01)

  const totalBankTry = filteredBanks.reduce((acc, b) => acc + getTryEquivalent(Number(b.balance || 0), b.currency || 'TRY'), 0)
  const totalCashTry = filteredCashes.reduce((acc, c) => acc + getTryEquivalent(Number(c.balance || 0), c.currency || 'TRY'), 0)
  const totalCreditTry = filteredCards.reduce((acc, c) => acc + Number(c.current_debt || 0), 0)
  const totalStockTry = filteredStocks.reduce((acc, s) => acc + getTryEquivalent(s.quantity * s.unit_price * (1 + (s.vat_rate || 0)/100), s.currency || 'TRY'), 0)
  const totalCustomerTry = activeCustomers.reduce((acc, c) => acc + getTryEquivalent(Number(c.balance || 0), c.currency || 'TRY'), 0)
  const totalSupplierTry = activeSuppliers.reduce((acc, s) => acc + getTryEquivalent(Number(s.balance || 0), s.currency || 'TRY'), 0)

  const warehouseTotals = filteredWarehouses.map(wh => {
    const whStocks = filteredStocks.filter(s => s.warehouse_id === wh.id)
    const val = whStocks.reduce((acc, s) => acc + getTryEquivalent(s.quantity * s.unit_price * (1 + (s.vat_rate || 0)/100), s.currency || 'TRY'), 0)
    return { ...wh, totalValue: val }
  }).filter(wh => wh.totalValue > 0)

  const isSelectedCompanyPersonal = Boolean(companies.find(c => c.id === effectiveCompanyId)?.is_personal)

  const commercialExpensesList = filteredExpenses.filter(e => {
    if (isSelectedCompanyPersonal) {
      // Şahsi merkez tek başına seçildiğinde, merkezin kendi harcamaları P&L analizine dahil edilir
      return isMatch(e.company_id)
    }
    // Holding veya ticari şirket görünümünde şahsi merkez giderleri ticari bilançoya karıştırılmaz
    return e.company_id && !companies.find(c => c.id === e.company_id)?.is_personal
  })
  const personalExpensesList = isAdmin ? filteredExpenses.filter(e => !e.company_id || companies.find(c => c.id === e.company_id)?.is_personal) : []
  
  // POS (Mağaza) Nakit Giderlerinin Hesaplanması (Genel Giderlerden ödenen EXP kayıtları çifte sayılmaz)
  const posExpTotalComm = posTxs.filter(t => 
    t.category_id === 'gider' && 
    isMatch(t.company_id) && 
    (isSelectedCompanyPersonal ? true : (!t.company_id || !companies.find(c => c.id === t.company_id)?.is_personal)) &&
    !t.description?.includes('[EXP-') && 
    !t.description?.startsWith('Gider Ödemesi') &&
    !isSupplierPaymentPosRow(t.description)
  ).reduce((acc, t) => acc + Number(t.cash) + Number(t.card), 0)

  const posExpTotalPers = isAdmin ? posTxs.filter(t => 
    t.category_id === 'gider' && 
    isMatch(t.company_id) && 
    (t.company_id && companies.find(c => c.id === t.company_id)?.is_personal) &&
    !t.description?.includes('[EXP-') && 
    !t.description?.startsWith('Gider Ödemesi') &&
    !isSupplierPaymentPosRow(t.description)
  ).reduce((acc, t) => acc + Number(t.cash) + Number(t.card), 0) : 0

  const posCommTotalComm = bankCommTxs.filter(t => isMatch(t.company_id) && (isSelectedCompanyPersonal ? true : (!t.company_id || !companies.find(c => c.id === t.company_id)?.is_personal))).reduce((acc, t) => acc + (t.amount * (t.exchange_rate || 1)), 0)

  // Stoksuz tedarikçi hizmet alımları gider; dış servis/fason maliyeti SMM'dir (lib/supplier-pnl.ts)
  const isPersonalComp = (compId: string | null) => Boolean(compId && companies.find(c => c.id === compId)?.is_personal)
  const supplierServiceDebts = supplierTxs.filter(t => isMatch(t.company_id) && classifySupplierDebt(t) === 'service_purchase')
  const suppSvcComm = supplierServiceDebts.filter(t => isSelectedCompanyPersonal || (t.company_id && !isPersonalComp(t.company_id))).reduce((acc, t) => acc + t.amount * (t.exchange_rate || 1), 0)
  const suppSvcPers = isAdmin ? supplierServiceDebts.filter(t => !t.company_id || isPersonalComp(t.company_id)).reduce((acc, t) => acc + t.amount * (t.exchange_rate || 1), 0) : 0

  const totalCommExpTry = commercialExpensesList.reduce((acc, e) => acc + (e.amount * (e.exchange_rate || 1)), 0) + posExpTotalComm + posCommTotalComm + suppSvcComm
  const totalPersExpTry = personalExpensesList.reduce((acc, e) => acc + (e.amount * (e.exchange_rate || 1)), 0) + posExpTotalPers + suppSvcPers

  const commExpBreakdown = visibleCompanies.filter(c => !c.is_personal).map(c => {
    const expTxsTotal = commercialExpensesList.filter(e => e.company_id === c.id).reduce((acc, e) => acc + (e.amount * (e.exchange_rate || 1)), 0)
    const posTxsTotal = posTxs.filter(t => 
      t.category_id === 'gider' && 
      t.company_id === c.id &&
      !t.description?.includes('[EXP-') && 
      !t.description?.startsWith('Gider Ödemesi') &&
      !isSupplierPaymentPosRow(t.description)
    ).reduce((acc, t) => acc + Number(t.cash) + Number(t.card), 0)
    const suppSvcTotal = supplierServiceDebts.filter(t => t.company_id === c.id).reduce((acc, t) => acc + t.amount * (t.exchange_rate || 1), 0)
    const commTotal = bankCommTxs.filter(t => t.company_id === c.id).reduce((acc, t) => acc + (t.amount * (t.exchange_rate || 1)), 0)
    return { id: c.id, name: c.name, total: expTxsTotal + posTxsTotal + suppSvcTotal + commTotal }
  }).filter(c => c.total > 0).sort((a, b) => b.total - a.total)

  const persExpBreakdown = isAdmin ? (() => {
    const cleanCat = (rawName?: string | null): string => {
      if (!rawName) return 'Diğer'
      let name = rawName
      if (name.startsWith('fixed::')) name = name.slice(7)
      else if (name.startsWith('variable::')) name = name.slice(10)
      if (name.includes('::')) {
        const parts = name.split('::')
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(parts[0])) {
          name = parts.slice(1).join('::')
        }
      }
      return name.trim() || 'Diğer'
    }
    const map = new Map<string, number>()
    personalExpensesList.forEach(e => {
      const catName = cleanCat(e.category?.name)
      const amt = (e.amount || 0) * (e.exchange_rate || 1)
      map.set(catName, (map.get(catName) || 0) + amt)
    })
    return Array.from(map.entries())
      .map(([name, total]) => ({ id: name, name, total }))
      .filter(c => c.total > 0)
      .sort((a, b) => b.total - a.total)
  })() : []

  const filteredLoans = loans.filter(l => l.status === 'active' && isMatch(l.company_id))
  const totalLoanDebtTry = filteredLoans.reduce((acc, l) => acc + Number(l.remaining_principal || 0), 0)

  const netFinancialPosition = totalBankTry + totalCashTry + totalCustomerTry - totalSupplierTry - totalCreditTry - totalLoanDebtTry

  const pnlData = useMemo(() => {
    const now = new Date()
    const shortMonthNames = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"]
    const fullMonthNames = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"]
    const dayNames = ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"]

    const posCategoryLabels: Record<string, string> = {
      aksesuar: 'Aksesuar & Sarf',
      oyun_prog: 'Oyun & Program',
      dvd_harici: 'DVD & Hariciye',
      orjinal: 'Orijinal Film/Oyun',
      diger: 'Diğer Hizmet/Gelir',
      servis: 'Servis Satışı',
      fotokopi: 'Fotokopi / Baskı',
      gider: 'Mağaza Gideri'
    }

    const getCompLabel = (compId: string | null | undefined) => {
      if (!compId) return 'Ortak / Bağımsız'
      return companies.find(c => c.id === compId)?.name || 'Merkez'
    }

    interface PnlBreakdownItem {
      id: string
      category: string
      title: string
      subtitle?: string
      companyName: string
      amount: number
    }

    interface Point {
      key: string
      label: string
      summaryLabel: string
      fullLabel: string
      startDate: string
      endDate: string
      revenue: number
      cost: number
      expense: number
      profit: number
      marginPct: number
      posRev: number
      posCost: number
      posProfit: number
      subRev: number
      subCost: number
      subProfit: number
      interestRev: number
      revenueDetails: PnlBreakdownItem[]
      costDetails: PnlBreakdownItem[]
      expenseDetails: PnlBreakdownItem[]
      posProfitDetails: PnlBreakdownItem[]
      subProfitDetails: PnlBreakdownItem[]
      jobProfit: number
      jobProfitDetails: PnlBreakdownItem[]
      interestDetails: PnlBreakdownItem[]
      isCurrent: boolean
      isFuture?: boolean
    }

    const points: Point[] = []

    const formatISO = (d: Date) => {
      const y = d.getFullYear()
      const m = String(d.getMonth() + 1).padStart(2, '0')
      const day = String(d.getDate()).padStart(2, '0')
      return `${y}-${m}-${day}`
    }

    if (pnlPeriod === 'monthly') {
      // Son 12 Ay
      for (let i = 11; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
        const yyyy = d.getFullYear()
        const mm = String(d.getMonth() + 1).padStart(2, '0')
        const key = `${yyyy}-${mm}`
        const lastDay = new Date(yyyy, d.getMonth() + 1, 0).getDate()
        const startDate = `${yyyy}-${mm}-01`
        const endDate = `${yyyy}-${mm}-${String(lastDay).padStart(2, '0')}`
        const label = `${shortMonthNames[d.getMonth()]} ${String(yyyy).slice(2)}`
        const fullLabel = `${fullMonthNames[d.getMonth()]} ${yyyy}`
        const summaryLabel = label

        points.push({
          key,
          label,
          summaryLabel,
          fullLabel,
          startDate,
          endDate,
          revenue: 0,
          cost: 0,
          expense: 0,
          profit: 0,
          marginPct: 0,
          posRev: 0,
          posCost: 0,
          posProfit: 0,
          subRev: 0,
          subCost: 0,
          subProfit: 0,
          interestRev: 0,
          revenueDetails: [],
          costDetails: [],
          expenseDetails: [],
          posProfitDetails: [],
          subProfitDetails: [],
          jobProfit: 0,
          jobProfitDetails: [],
          interestDetails: [],
          isCurrent: i === 0
        })
      }
    } else if (pnlPeriod === 'weekly') {
      // Son 16 Hafta (Pazartesi - Pazar)
      const currentDayOfWeek = now.getDay()
      const distToMonday = currentDayOfWeek === 0 ? 6 : currentDayOfWeek - 1
      const thisMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - distToMonday)

      for (let i = 15; i >= 0; i--) {
        const mon = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - i * 7)
        const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6)
        const startDate = formatISO(mon)
        const endDate = formatISO(sun)
        const key = `W_${startDate}`

        const label = mon.getMonth() === sun.getMonth()
          ? `${mon.getDate()}-${sun.getDate()} ${shortMonthNames[sun.getMonth()]}`
          : `${mon.getDate()} ${shortMonthNames[mon.getMonth()]}-${sun.getDate()} ${shortMonthNames[sun.getMonth()]}`

        const fullLabel = `${mon.getDate()} ${fullMonthNames[mon.getMonth()]} - ${sun.getDate()} ${fullMonthNames[sun.getMonth()]} ${sun.getFullYear()}`
        const summaryLabel = label

        points.push({
          key,
          label,
          summaryLabel,
          fullLabel,
          startDate,
          endDate,
          revenue: 0,
          cost: 0,
          expense: 0,
          profit: 0,
          marginPct: 0,
          posRev: 0,
          posCost: 0,
          posProfit: 0,
          subRev: 0,
          subCost: 0,
          subProfit: 0,
          interestRev: 0,
          revenueDetails: [],
          costDetails: [],
          expenseDetails: [],
          posProfitDetails: [],
          subProfitDetails: [],
          jobProfit: 0,
          jobProfitDetails: [],
          interestDetails: [],
          isCurrent: i === 0
        })
      }
    } else {
      // Mevcut Ayın Günleri (1 - Ayın Son Günü)
      const currentYear = now.getFullYear()
      const currentMonth = now.getMonth()
      const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate()
      const todayDate = now.getDate()

      for (let day = 1; day <= daysInMonth; day++) {
        const d = new Date(currentYear, currentMonth, day)
        const dateStr = formatISO(d)
        const key = dateStr
        const label = String(day)
        const summaryLabel = `${day} ${shortMonthNames[currentMonth]}`
        const fullLabel = `${day} ${fullMonthNames[currentMonth]} ${currentYear} (${dayNames[d.getDay()]})`
        const isToday = day === todayDate && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
        const isFuture = day > todayDate

        points.push({
          key,
          label,
          summaryLabel,
          fullLabel,
          startDate: dateStr,
          endDate: dateStr,
          revenue: 0,
          cost: 0,
          expense: 0,
          profit: 0,
          marginPct: 0,
          posRev: 0,
          posCost: 0,
          posProfit: 0,
          subRev: 0,
          subCost: 0,
          subProfit: 0,
          interestRev: 0,
          revenueDetails: [],
          costDetails: [],
          expenseDetails: [],
          posProfitDetails: [],
          subProfitDetails: [],
          jobProfit: 0,
          jobProfitDetails: [],
          interestDetails: [],
          isCurrent: isToday,
          isFuture
        })
      }
    }

    const findPoint = (dateStr: string | null | undefined): Point | undefined => {
      if (!dateStr) return undefined
      const cleanDate = dateStr.substring(0, 10)
      if (pnlPeriod === 'monthly') {
        const mKey = cleanDate.substring(0, 7)
        return points.find(p => p.key === mKey)
      } else if (pnlPeriod === 'weekly') {
        return points.find(p => cleanDate >= p.startDate && cleanDate <= p.endDate)
      } else {
        return points.find(p => p.key === cleanDate)
      }
    }

    // 1. Cari ve Abonelik Gelirleri (Açılış bakiyesi / devir işlemleri ciro sayılmaz; şahsi merkezde yalnızca o merkez seçiliyse sayılır)
    const customerSales = customerTxs.filter(t => isMatch(t.company_id) && t.tx_type === 'debt' && !isServiceTicketDebt(t.description) && (!t.company_id || !companies.find(c => c.id === t.company_id)?.is_personal || isSelectedCompanyPersonal) && !t.description?.toLowerCase().includes('açılış') && !t.description?.toLowerCase().includes('devir'))
    customerSales.forEach(tx => {
      const dStr = tx.tx_date || tx.created_at
      const pt = findPoint(dStr)
      if (pt) {
        const val = tx.amount * (tx.exchange_rate || 1)
        pt.revenue += val
        const custName = customers.find(c => c.id === tx.customer_id)?.name || 'Müşteri'
        pt.revenueDetails.push({
          id: `cust_${tx.id}`,
          category: 'Cari Fatura / Satış',
          title: `${custName} — ${tx.description || 'Cari Satış'}`,
          subtitle: dStr ? formatDateTR(dStr.substring(0, 10)) : undefined,
          companyName: getCompLabel(tx.company_id),
          amount: val
        })
      }
    })
    subscriptions.filter(s => isMatch(s.company_id)).forEach((sub, idx) => {
      const pt = findPoint(sub.start_date)
      if (pt) {
        const subRate = subscriptionRate(sub, { USD: rates.USD || 34.25, EUR: rates.EUR || 37.80 })
        const revVal = sub.sale_price * subRate
        const costVal = (sub.cost_price || 0) * subRate
        pt.revenue += revVal
        pt.cost += costVal
        pt.subRev += revVal
        pt.subCost += costVal
        const subTitle = `${sub.username || sub.full_name || 'Abonelik'}${sub.reference_note ? ` (${sub.reference_note})` : ''}`
        if (revVal > 0) {
          pt.revenueDetails.push({
            id: `sub_rev_${sub.id || idx}`,
            category: isBulgariaSubscription(sub) ? 'Abonelik · Bulgaristan' : 'Abonelik (tvghost)',
            title: subTitle,
            subtitle: sub.start_date ? formatDateTR(sub.start_date) : undefined,
            companyName: getCompLabel(sub.company_id),
            amount: revVal
          })
        }
        if (costVal > 0) {
          pt.costDetails.push({
            id: `sub_cost_${sub.id || idx}`,
            category: isBulgariaSubscription(sub) ? 'Abonelik Kredi SMM · Bulgaristan' : 'Abonelik Kredi SMM',
            title: `${subTitle} — Kredi Maliyeti`,
            subtitle: sub.start_date ? formatDateTR(sub.start_date) : undefined,
            companyName: getCompLabel(sub.company_id),
            amount: costVal
          })
        }
        pt.subProfitDetails.push({
          id: `sub_prf_${sub.id || idx}`,
          category: isBulgariaSubscription(sub) ? 'Abonelik Net Kârı · Bulgaristan' : 'Abonelik Net Kârı',
          title: subTitle,
          subtitle: `Satış: ${formatMoney(revVal, 'TRY').formatted} • Maliyet: ${formatMoney(costVal, 'TRY').formatted}`,
          companyName: getCompLabel(sub.company_id),
          amount: revVal - costVal
        })
      }
    })

    // 2. Stok ve Abonelik Maliyetleri
    stockTxs.filter(t => isMatch(t.company_id) && t.tx_type === 'out').forEach((tx, idx) => {
      const pt = findPoint(tx.tx_date)
      if (pt) {
        const desc = tx.description || ''
        const isTransfer = desc.includes('[TRF-')
        const isProfitTransfer = isTransfer && (desc.includes('Depo Transfer Satışı') || desc.includes('Kâr:'))

        // Standart dahili transferlerde merkezler arası fiziki yer değişimi olduğundan operasyonel P&L gideri/zararı yazılmaz
        if (isTransfer && !isProfitTransfer) {
          return
        }

        const costVal = getTryEquivalent(tx.quantity * tx.unit_price, tx.currency || 'TRY')
        pt.cost += costVal
        if (costVal > 0) {
          const stkName = rawStocks.find(s => s.id === tx.stock_id)?.name || 'Stok / Yedek Parça'
          pt.costDetails.push({
            id: `stx_${tx.id || idx}`,
            category: isProfitTransfer ? 'İç Transfer Satış Maliyeti' : 'Stok / Parça Çıkışı',
            title: `${stkName} (${tx.quantity} Adet)`,
            subtitle: tx.description || (tx.tx_date ? formatDateTR(tx.tx_date) : undefined),
            companyName: getCompLabel(tx.company_id),
            amount: costVal
          })
        }

        // Model 3: Kârlı iç transfer satışı ise, kaynak merkezin hasılatına transfer satış gelirini ekle
        if (isProfitTransfer) {
          const trfPriceMatch = desc.match(/B\.Transfer:\s*([0-9.,]+)\s*([A-Z]+)/)
          let trfRevenueTRY = 0
          if (trfPriceMatch) {
            const trfPrice = parseFloat(trfPriceMatch[1].replace(',', '.')) || 0
            const trfCurr = trfPriceMatch[2] || tx.currency || 'TRY'
            trfRevenueTRY = getTryEquivalent(tx.quantity * trfPrice, trfCurr)
          } else {
            trfRevenueTRY = costVal
          }

          if (trfRevenueTRY > 0) {
            pt.revenue += trfRevenueTRY
            const stkName = rawStocks.find(s => s.id === tx.stock_id)?.name || 'Stok / Yedek Parça'
            pt.revenueDetails.push({
              id: `trf_rev_${tx.id || idx}`,
              category: 'İç Transfer Satış Hasılatı',
              title: `${stkName} (${tx.quantity} Adet)`,
              subtitle: tx.description || (tx.tx_date ? formatDateTR(tx.tx_date) : undefined),
              companyName: getCompLabel(tx.company_id),
              amount: trfRevenueTRY
            })
          }
        }
      }
    })

    // 3. Ticari Giderler ve POS Komisyon Kesintileri
    commercialExpensesList.forEach(exp => {
      const dStr = exp.tx_date || exp.created_at
      const pt = findPoint(dStr)
      if (pt) {
        const val = exp.amount * (exp.exchange_rate || 1)
        pt.expense += val
        const rawCat = exp.category?.name || ''
        const cleanCat = rawCat.startsWith('REC_TEMPLATE::') ? 'Sabit Gider' : (rawCat || 'Genel Gider')
        let sourceName = ''
        if (exp.payment_source_type === 'cash') {
          sourceName = cashes.find(c => c.id === exp.payment_source_id)?.name || 'Nakit Kasa'
        } else if (exp.payment_source_type === 'bank') {
          const b = banks.find(x => x.id === exp.payment_source_id)
          sourceName = b ? `${b.bank_name} (${b.account_name})` : 'Banka Hesabı'
        } else if (exp.payment_source_type === 'card') {
          sourceName = cards.find(c => c.id === exp.payment_source_id)?.name || 'Kredi Kartı'
        }
        pt.expenseDetails.push({
          id: `exp_${exp.id}`,
          category: cleanCat,
          title: (exp.description || cleanCat).replace(/\s*\[[^\]]+\]/g, ''),
          subtitle: [sourceName ? `Kaynak: ${sourceName}` : '', dStr ? formatDateTR(dStr.substring(0, 10)) : ''].filter(Boolean).join(' • '),
          companyName: getCompLabel(exp.company_id),
          amount: val
        })
      }
    })
    bankCommTxs.filter(t => isMatch(t.company_id)).forEach(comm => {
      const dStr = comm.tx_date || comm.created_at
      const pt = findPoint(dStr)
      if (pt) {
        const val = comm.amount * (comm.exchange_rate || 1)
        pt.expense += val
        pt.expenseDetails.push({
          id: `comm_${comm.id}`,
          category: 'POS Komisyon Kesintisi',
          title: comm.description || 'Z-Raporu POS Komisyonu',
          subtitle: dStr ? formatDateTR(dStr.substring(0, 10)) : undefined,
          companyName: getCompLabel(comm.company_id),
          amount: val
        })
      }
    })

    // 3b. Stoğa dönen müşteri iadeleri: ödeme gider satırındadır, geri gelen malın maliyeti SMM'den düşer
    returnedCosts(stockTxs, posTxs, getTryEquivalent).filter(r => isMatch(r.tx.company_id)).forEach(({ tx, costTry }) => {
      const pt = findPoint(tx.tx_date)
      if (!pt || costTry <= 0) return
      pt.cost -= costTry
      pt.costDetails.push({
        id: `ret_${tx.id}`,
        category: 'Müşteri İadesi (Stoğa Dönen)',
        title: `${rawStocks.find(s => s.id === tx.stock_id)?.name || 'Ürün'} (${tx.quantity} Adet)`,
        subtitle: tx.description,
        companyName: getCompLabel(tx.company_id),
        amount: -costTry
      })
    })

    // 4. Mağaza Satış (POS) P&L Entegrasyonu (Çifte Sayım Korumalı)
    posTxs.filter(t => isMatch(t.company_id)).forEach(tx => {
      const pt = findPoint(tx.date)
      if (pt) {
        const cashAmt = Number(tx.cash || 0)
        const cardAmt = Number(tx.card || 0)
        const amount = cashAmt + cardAmt
        if (tx.category_id === 'gider') {
          // Tedarikçi ödemesi borç kapatmadır; maliyeti stok SMM'si veya tedarikçi borcundan gelir
          if (!tx.description?.includes('[EXP-') && !tx.description?.startsWith('Gider Ödemesi') && !isSupplierPaymentPosRow(tx.description)) {
            pt.expense += amount
            pt.expenseDetails.push({
              id: `pos_exp_${tx.id}`,
              category: 'Mağaza Günlük Gider',
              title: tx.description || 'Mağaza Kasa Çıkışı',
              subtitle: `Kaynak: Mağaza POS Kasa${tx.date ? ` • ${formatDateTR(tx.date)}` : ''}`,
              companyName: getCompLabel(tx.company_id),
              amount
            })
          }
        } else {
          pt.revenue += amount
          pt.posRev += amount
          const cost = Number(tx.cost || 0)
          pt.posCost += cost
          const catLabel = posCategoryLabels[tx.category_id] || 'Mağaza Satışı'
          const payMethodLabel = cashAmt > 0 && cardAmt > 0 ? 'Nakit + Kart' : cardAmt > 0 ? 'Kredi Kartı' : 'Nakit'
          pt.revenueDetails.push({
            id: `pos_rev_${tx.id}`,
            category: `POS: ${catLabel}`,
            title: tx.description || catLabel,
            subtitle: `${payMethodLabel}${tx.date ? ` • ${formatDateTR(tx.date)}` : ''}`,
            companyName: getCompLabel(tx.company_id),
            amount
          })
          pt.posProfitDetails.push({
            id: `pos_prf_${tx.id}`,
            category: catLabel,
            title: tx.description || catLabel,
            subtitle: `Satış: ${formatMoney(amount, 'TRY').formatted} • Maliyet: ${formatMoney(cost, 'TRY').formatted}`,
            companyName: getCompLabel(tx.company_id),
            amount: amount - cost
          })
          if (!tx.stock_id && cost > 0) {
            pt.cost += cost
            pt.costDetails.push({
              id: `pos_cost_${tx.id}`,
              category: `POS Ürün Maliyeti (${catLabel})`,
              title: `${tx.description || catLabel}`,
              subtitle: `Satış Tutarı: ${formatMoney(amount, 'TRY').formatted}`,
              companyName: getCompLabel(tx.company_id),
              amount: cost
            })
          }
        }
      }
    })

    // 5. Teknik Servis Teslimat Gelirleri
    techTickets.filter(t => isMatch(t.company_id) && t.status === 'delivered' && t.payment_method !== 'free').forEach(ticket => {
      const dStr = ticket.delivered_at || ticket.created_at
      const pt = findPoint(dStr)
      if (pt) {
        const val = Number(ticket.total_cost || 0)
        pt.revenue += val
        if (val > 0) {
          pt.revenueDetails.push({
            id: `srv_${ticket.id}`,
            category: 'Teknik Servis',
            title: `${ticket.ticket_no} — ${ticket.customer_name || 'Müşteri'} (${ticket.brand_model || 'Cihaz'})`,
            subtitle: `${ticket.payment_method === 'card' ? 'Kredi Kartı' : ticket.payment_method === 'bank' ? 'Havale / EFT' : 'Nakit'}${dStr ? ` • ${formatDateTR(dStr.substring(0, 10))}` : ''}`,
            companyName: getCompLabel(ticket.company_id),
            amount: val
          })
        }
      }
    })

    // 5b. Tedarikçi hizmet alımları (gider) ve dış servis / fason maliyeti (SMM) — borç tarihinde
    supplierTxs.forEach(tx => {
      const kind = classifySupplierDebt(tx)
      if (!kind || !isMatch(tx.company_id)) return
      if (!isSelectedCompanyPersonal && (!tx.company_id || isPersonalComp(tx.company_id))) return
      const pt = findPoint(tx.tx_date)
      if (!pt) return
      const val = tx.amount * (tx.exchange_rate || 1)
      const item: PnlBreakdownItem = {
        id: `supp_${tx.id}`,
        category: SUPPLIER_COST_LABEL[kind],
        title: tx.description || SUPPLIER_COST_LABEL[kind],
        subtitle: [suppliers.find(sp => sp.id === tx.supplier_id)?.company_name, formatDateTR(tx.tx_date)].filter(Boolean).join(' • '),
        companyName: getCompLabel(tx.company_id),
        amount: val
      }
      if (kind === 'outsourced_service') { pt.cost += val; pt.costDetails.push(item) }
      else { pt.expense += val; pt.expenseDetails.push(item) }
    })

    // 6. Faiz & Finansman Gelirleri (Mevduat / Günlük Faiz Geliri)
    bankInterestTxs.forEach(tx => {
      const bankObj = banks.find(b => b.id === tx.bank_account_id)
      const compId = tx.company_id || bankObj?.company_id || null
      if (!isMatch(compId)) return
      const dStr = tx.tx_date || tx.created_at
      const pt = findPoint(dStr)
      if (pt) {
        const val = tx.amount * (tx.exchange_rate || 1)
        pt.revenue += val
        pt.interestRev += val
        const itemObj: PnlBreakdownItem = {
          id: `int_${tx.id}`,
          category: 'Mevduat Faiz Geliri',
          title: tx.description || 'Günlük Faiz Geliri',
          subtitle: bankObj ? `${bankObj.bank_name} (${bankObj.account_name})` : undefined,
          companyName: getCompLabel(compId),
          amount: val
        }
        pt.revenueDetails.push(itemObj)
        pt.interestDetails.push(itemObj)
      }
    })

    // 7. İş bazlı kâr dökümü: cari satışlar + teknik servis (yalnız gösterim, toplamları değiştirmez).
    const jobTickets = techTickets.filter(t => isMatch(t.company_id) && t.status === 'delivered' && t.payment_method !== 'free' && Number(t.total_cost || 0) > 0)
    const jobCosts = linkJobCosts({
      sales: customerSales.map((tx): JobSale => ({
        id: tx.id,
        date: tx.tx_date || tx.created_at,
        companyId: tx.company_id,
        customerId: tx.customer_id,
        description: tx.description || '',
        stockTxIds: (tx.invoice_lines || []).map(l => l.stockTxId).filter(Boolean),
        lineNames: (tx.invoice_lines || []).map(l => l.name).filter(Boolean)
      })),
      tickets: jobTickets.map(t => ({ id: t.id, ticketNo: t.ticket_no })),
      stockCosts: stockTxs.filter(t => t.tx_type === 'out' && t.id).map((t): JobCost => ({
        id: t.id || '',
        date: t.tx_date,
        companyId: t.company_id,
        description: t.description || '',
        amount: getTryEquivalent(t.quantity * t.unit_price, t.currency || 'TRY')
      })),
      otherCosts: [
        ...commercialExpensesList.map(e => ({ ...e, tx_date: e.tx_date || e.created_at })),
        ...supplierTxs.filter(t => classifySupplierDebt(t))
      ].map((c): JobCost => ({
        id: c.id,
        date: c.tx_date,
        companyId: c.company_id,
        description: c.description || '',
        amount: c.amount * (c.exchange_rate || 1)
      })),
      customers
    })
    const pushJob = (id: string, date: string, category: string, title: string, companyId: string | null, revenue: number) => {
      const pt = findPoint(date)
      if (!pt) return
      const costs = jobCosts.get(id) || []
      const cost = costs.reduce((sum, c) => sum + c.amount, 0)
      pt.jobProfit += revenue - cost
      pt.jobProfitDetails.push({
        id: `job_${id}`,
        category,
        title,
        subtitle: `Satış: ${formatMoney(revenue, 'TRY').formatted} • ${costs.length > 0 ? `Maliyet: ${formatMoney(cost, 'TRY').formatted}` : 'Bağlı maliyet yok'}`,
        companyName: getCompLabel(companyId),
        amount: revenue - cost
      })
    }
    customerSales.forEach(tx => {
      const lineNames = (tx.invoice_lines || []).map(l => l.name).filter(Boolean).join(', ')
      const custName = customers.find(c => c.id === tx.customer_id)?.name || 'Müşteri'
      pushJob(tx.id, tx.tx_date || tx.created_at, 'Cari Satış', `${custName} — ${lineNames || tx.description || 'Satış'}`, tx.company_id, tx.amount * (tx.exchange_rate || 1))
    })
    jobTickets.forEach(t => {
      pushJob(t.id, t.delivered_at || t.created_at, 'Teknik Servis', `${t.ticket_no} — ${t.customer_name || 'Müşteri'} (${t.brand_model || 'Cihaz'})`, t.company_id, Number(t.total_cost))
    })

    let maxVal = 100
    points.forEach(p => {
      p.profit = p.revenue - p.cost - p.expense
      p.posProfit = p.posRev - p.posCost
      p.subProfit = p.subRev - p.subCost
      p.marginPct = p.revenue > 0 ? (p.profit / p.revenue) * 100 : 0
      const totalOut = p.cost + p.expense
      const barMax = Math.max(p.revenue, totalOut)
      if (barMax > maxVal) maxVal = barMax
    })

    const currIdx = points.findIndex(p => p.isCurrent)
    const currPoint = (currIdx >= 0 ? points[currIdx] : points[points.length - 1]) || { revenue: 0, cost: 0, expense: 0, profit: 0, posRev: 0, posCost: 0, posProfit: 0, interestRev: 0, marginPct: 0 }
    const prevPoint = (currIdx > 0 ? points[currIdx - 1] : (points[points.length - 2] || { revenue: 0, cost: 0, expense: 0, profit: 0, posRev: 0, posCost: 0, posProfit: 0, interestRev: 0, marginPct: 0 }))

    const calculateTrend = (curr: number, prev: number) => {
      if (prev === 0 && curr > 0) return { percent: 100, isUp: true }
      if (prev === 0 && curr === 0) return { percent: 0, isUp: true }
      const diff = curr - prev
      const percent = Math.abs((diff / prev) * 100)
      return { percent: percent > 999 ? 999 : percent, isUp: diff >= 0 }
    }

    const revenueTrend = calculateTrend(currPoint.revenue, prevPoint.revenue)
    const profitTrend = calculateTrend(currPoint.profit, prevPoint.profit)
    const posProfitTrend = calculateTrend(currPoint.posProfit, prevPoint.posProfit)

    return {
      points,
      maxVal,
      currPoint,
      prevPoint,
      revenueTrend,
      profitTrend,
      posProfitTrend
    }
  }, [pnlPeriod, customerTxs, customers, rawStocks, cashes, cards, bankCommTxs, subscriptions, stockTxs, commercialExpensesList, posTxs, techTickets, bankInterestTxs, banks, companies, isMatch, rates, supplierTxs, suppliers, isSelectedCompanyPersonal])

  const stockValuationData = useMemo(() => {
    const now = new Date()
    const todayISO = getLocalTodayISO()
    const currentYear = now.getFullYear()
    const currentMonth = now.getMonth()
    const todayDate = now.getDate()

    const shortMonthNames = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"]
    const fullMonthNames = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"]
    const dayNames = ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"]

    type StockPoint = {
      key: string
      label: string
      summaryLabel: string
      fullLabel: string
      startDate: string
      endDate: string
      inVal: number
      outVal: number
      netChange: number
      stockValuation: number
      changeFromPrev: number
      isCurrent: boolean
      isFuture?: boolean
    }

    const points: StockPoint[] = []

    const formatISO = (d: Date) => {
      const y = d.getFullYear()
      const m = String(d.getMonth() + 1).padStart(2, '0')
      const day = String(d.getDate()).padStart(2, '0')
      return `${y}-${m}-${day}`
    }

    if (pnlPeriod === 'monthly') {
      // Son 12 Ay
      for (let i = 11; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
        const yyyy = d.getFullYear()
        const mm = String(d.getMonth() + 1).padStart(2, '0')
        const key = `${yyyy}-${mm}`
        const lastDay = new Date(yyyy, d.getMonth() + 1, 0).getDate()
        const startDate = `${yyyy}-${mm}-01`
        const endDate = `${yyyy}-${mm}-${String(lastDay).padStart(2, '0')}`
        const label = `${shortMonthNames[d.getMonth()]} ${String(yyyy).slice(2)}`
        const fullLabel = `${fullMonthNames[d.getMonth()]} ${yyyy}`
        const summaryLabel = label

        points.push({
          key,
          label,
          summaryLabel,
          fullLabel,
          startDate,
          endDate,
          inVal: 0,
          outVal: 0,
          netChange: 0,
          stockValuation: 0,
          changeFromPrev: 0,
          isCurrent: i === 0
        })
      }
    } else if (pnlPeriod === 'weekly') {
      // Son 16 Hafta
      const currentDayOfWeek = now.getDay()
      const distToMonday = currentDayOfWeek === 0 ? 6 : currentDayOfWeek - 1
      const thisMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - distToMonday)

      for (let i = 15; i >= 0; i--) {
        const mon = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - i * 7)
        const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6)
        const startDate = formatISO(mon)
        const endDate = formatISO(sun)
        const key = `W_${startDate}`

        const label = mon.getMonth() === sun.getMonth()
          ? `${mon.getDate()}-${sun.getDate()} ${shortMonthNames[sun.getMonth()]}`
          : `${mon.getDate()} ${shortMonthNames[mon.getMonth()]}-${sun.getDate()} ${shortMonthNames[sun.getMonth()]}`

        const fullLabel = `${mon.getDate()} ${fullMonthNames[mon.getMonth()]} - ${sun.getDate()} ${fullMonthNames[sun.getMonth()]} ${sun.getFullYear()}`
        const summaryLabel = label

        points.push({
          key,
          label,
          summaryLabel,
          fullLabel,
          startDate,
          endDate,
          inVal: 0,
          outVal: 0,
          netChange: 0,
          stockValuation: 0,
          changeFromPrev: 0,
          isCurrent: i === 0
        })
      }
    } else {
      // Günlük: Mevcut Ayın Günleri
      const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate()

      for (let day = 1; day <= daysInMonth; day++) {
        const d = new Date(currentYear, currentMonth, day)
        const dateStr = formatISO(d)
        const key = dateStr
        const label = String(day)
        const summaryLabel = `${day} ${shortMonthNames[currentMonth]}`
        const fullLabel = `${day} ${fullMonthNames[currentMonth]} ${currentYear} (${dayNames[d.getDay()]})`
        const isToday = day === todayDate && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
        const isFuture = day > todayDate

        points.push({
          key,
          label,
          summaryLabel,
          fullLabel,
          startDate: dateStr,
          endDate: dateStr,
          inVal: 0,
          outVal: 0,
          netChange: 0,
          stockValuation: 0,
          changeFromPrev: 0,
          isCurrent: isToday,
          isFuture
        })
      }
    }

    // İlgili Depo / Depolar
    const targetWhIds = selectedStockWhId === 'all'
      ? filteredWarehouses.map(w => w.id)
      : [selectedStockWhId]

    const targetStocks = filteredStocks.filter(s => targetWhIds.includes(s.warehouse_id))
    const targetStockIds = new Set(targetStocks.map(s => s.id).filter(Boolean))

    // Güncel Anlık Stok Değeri (TRY)
    const currentValuation = targetStocks.reduce((acc, s) => {
      const vat = (s.vat_rate !== undefined && s.vat_rate !== null) ? Number(s.vat_rate) : 0
      const gross = Number(s.quantity || 0) * Number(s.unit_price || 0) * (1 + vat / 100)
      return acc + getTryEquivalent(gross, s.currency || 'TRY')
    }, 0)

    // İlgili Stok Hareketleri
    const relevantTxs = stockTxs.filter(tx => {
      if (tx.stock_id && targetStockIds.size > 0) {
        return targetStockIds.has(tx.stock_id)
      }
      if (selectedStockWhId === 'all' && tx.company_id) {
        return isMatch(tx.company_id)
      }
      return false
    })

    const getTxVal = (tx: StockTx) => {
      const vat = (tx.vat_rate !== undefined && tx.vat_rate !== null) ? Number(tx.vat_rate) : 0
      const gross = Number(tx.quantity || 0) * Number(tx.unit_price || 0) * (1 + vat / 100)
      return getTryEquivalent(gross, tx.currency || 'TRY')
    }

    // Her döneme ait giriş/çıkış hareketlerini topla
    points.forEach(pt => {
      relevantTxs.forEach(tx => {
        const dStr = (tx.tx_date || '').substring(0, 10)
        if (dStr >= pt.startDate && dStr <= pt.endDate) {
          const val = getTxVal(tx)
          if (tx.tx_type === 'in') pt.inVal += val
          else if (tx.tx_type === 'out') pt.outVal += val
        }
      })
      pt.netChange = pt.inVal - pt.outVal
    })

    // Geriye dönük kümülatif envanter değeri hesaplama
    points.forEach(pt => {
      if (pt.isFuture) {
        pt.stockValuation = currentValuation
      } else {
        let netMovementAfterPt = 0
        relevantTxs.forEach(tx => {
          const dStr = (tx.tx_date || '').substring(0, 10)
          if (dStr > pt.endDate && dStr <= todayISO) {
            const val = getTxVal(tx)
            if (tx.tx_type === 'in') netMovementAfterPt += val
            else if (tx.tx_type === 'out') netMovementAfterPt -= val
          }
        })
        pt.stockValuation = Math.max(0, currentValuation - netMovementAfterPt)
      }
    })

    // Önceki döneme göre fark (changeFromPrev)
    points.forEach((pt, idx) => {
      if (idx === 0) {
        pt.changeFromPrev = pt.netChange
      } else {
        pt.changeFromPrev = pt.stockValuation - points[idx - 1].stockValuation
      }
    })

    // Dönem başı değeri: ilk gerçekleşen noktanın başlangıcı
    const firstNonFuturePt = points.find(p => !p.isFuture) || points[0]
    const periodStartValuation = firstNonFuturePt ? Math.max(0, firstNonFuturePt.stockValuation - firstNonFuturePt.netChange) : currentValuation
    const periodEndValuation = currentValuation
    const totalChange = periodEndValuation - periodStartValuation
    const changePercent = periodStartValuation > 0
      ? Math.abs((totalChange / periodStartValuation) * 100)
      : (totalChange > 0 ? 100 : 0)

    const nonFuturePoints = points.filter(p => !p.isFuture)
    const totalIn = nonFuturePoints.reduce((acc, p) => acc + p.inVal, 0)
    const totalOut = nonFuturePoints.reduce((acc, p) => acc + p.outVal, 0)

    let maxVal = Math.max(...points.map(p => Math.max(p.stockValuation, p.inVal, p.outVal)), 100)
    if (maxVal <= 0) maxVal = 100

    const targetWhName = selectedStockWhId === 'all'
      ? `Tüm Depolar (${filteredWarehouses.length})`
      : (filteredWarehouses.find(w => w.id === selectedStockWhId)?.name || 'Seçili Depo')

    return {
      points,
      maxVal,
      currentValuation,
      periodStartValuation,
      periodEndValuation,
      totalChange,
      changePercent,
      isIncreasing: totalChange >= 0,
      totalIn,
      totalOut,
      targetWhName,
      targetWhIds
    }
  }, [pnlPeriod, selectedStockWhId, filteredWarehouses, filteredStocks, stockTxs, rates, isMatch])

  const allTimelineItems: TimelineItem[] = []
  
  customerTxs.filter(t => isMatch(t.company_id)).forEach(t => {
      allTimelineItems.push({
          id: `c_${t.id}`, date: t.tx_date || t.created_at?.substring(0, 10), sortDate: new Date(t.created_at || t.tx_date),
          module: 'customer', description: t.description || 'Müşteri İşlemi', amountTry: t.amount * (t.exchange_rate || 1),
          type: t.tx_type === 'debt' ? 'in' : 'out', companyId: t.company_id
      })
  })

  supplierTxs.filter(t => isMatch(t.company_id)).forEach(t => {
      allTimelineItems.push({
          id: `s_${t.id}`, date: t.tx_date || t.created_at?.substring(0, 10), sortDate: new Date(t.created_at || t.tx_date),
          module: 'supplier', description: t.description || 'Tedarikçi İşlemi', amountTry: t.amount * (t.exchange_rate || 1),
          type: t.tx_type === 'debt' ? 'debt' : 'out', companyId: t.company_id
      })
  })

  filteredExpenses.forEach(t => {
      allTimelineItems.push({
          id: `e_${t.id}`, date: t.tx_date || t.created_at?.substring(0, 10), sortDate: new Date(t.created_at || t.tx_date || ''),
          module: 'expense', description: t.description || 'Gider / Masraf', amountTry: t.amount * (t.exchange_rate || 1),
          type: 'expense', companyId: t.company_id
      })
  })

  techTickets.filter(t => isMatch(t.company_id) && t.status === 'delivered').forEach(t => {
      const dStr = t.delivered_at || t.created_at
      allTimelineItems.push({
          id: `srv_${t.id}`, date: dStr?.substring(0, 10), sortDate: new Date(dStr),
          module: 'technical-service', description: `Teknik Servis: ${t.ticket_no} - ${t.brand_model} (${t.customer_name})${t.payment_method === 'free' ? ' [Ücretsiz]' : ''}`,
          amountTry: t.payment_method === 'free' ? 0 : Number(t.total_cost || 0),
          type: 'in', companyId: t.company_id
      })
  })

  allTimelineItems.sort((a, b) => b.sortDate.getTime() - a.sortDate.getTime())
  const recentTransactions = allTimelineItems.slice(0, 30)

  // =====================================================================
  // --- CARİ BORÇ & ALACAK VE GEÇMİŞ DÖNEM KIYASLAMA MOTORU ---
  // =====================================================================
  const cariCutoffDate = useMemo(() => {
    const today = new Date()
    if (cariPeriod === 'month') {
      const yyyy = today.getFullYear()
      const mm = String(today.getMonth() + 1).padStart(2, '0')
      return `${yyyy}-${mm}-01` // Bu ayın başlangıcı (geçen ay sonu eşiği)
    } else {
      const d = new Date()
      d.setDate(d.getDate() - 30)
      const y = d.getFullYear()
      const m = String(d.getMonth() + 1).padStart(2, '0')
      const day = String(d.getDate()).padStart(2, '0')
      return `${y}-${m}-${day}`
    }
  }, [cariPeriod])

  const customerComparisonList = useMemo(() => {
    return customers.map(c => {
      const relevantTxs = customerTxs.filter(t => t.customer_id === c.id && isMatch(t.company_id))
      
      const custCurr = c.currency || 'TRY'
      const custRate = custCurr === 'USD' ? (rates.USD || 34.25) : custCurr === 'EUR' ? (rates.EUR || 37.80) : 1
      const currentBalNative = (!isRestricted && effectiveCompanyId === 'all')
        ? Number(c.balance || 0)
        : relevantTxs.reduce((acc, t) => {
            let val = Number(t.amount || 0)
            const txRate = Number(t.exchange_rate) || 1
            const txCurr = t.currency || 'TRY'
            if (custCurr === 'USD') {
              if (txCurr === 'TRY') val = val / (txRate || custRate)
              else if (txCurr === 'EUR') val = (val * (txRate || rates.EUR || 37.80)) / custRate
            } else if (custCurr === 'EUR') {
              if (txCurr === 'TRY') val = val / (txRate || custRate)
              else if (txCurr === 'USD') val = (val * (txRate || rates.USD || 34.25)) / custRate
            } else {
              if (txCurr !== 'TRY') val = val * txRate
            }
            return t.tx_type === 'debt' ? acc + val : acc - val
          }, 0)

      const currentBalTry = getTryEquivalent(currentBalNative, custCurr)

      let periodSalesNative = 0
      let periodPaymentsNative = 0

      relevantTxs.forEach(t => {
        const txDate = t.tx_date || t.created_at?.substring(0, 10)
        if (txDate >= cariCutoffDate) {
          let val = Number(t.amount || 0)
          const txRate = Number(t.exchange_rate) || 1
          const txCurr = t.currency || 'TRY'
          if (custCurr === 'USD') {
            if (txCurr === 'TRY') val = val / (txRate || custRate)
            else if (txCurr === 'EUR') val = (val * (txRate || rates.EUR || 37.80)) / custRate
          } else if (custCurr === 'EUR') {
            if (txCurr === 'TRY') val = val / (txRate || custRate)
            else if (txCurr === 'USD') val = (val * (txRate || rates.USD || 34.25)) / custRate
          } else {
            if (txCurr !== 'TRY') val = val * txRate
          }
          if (t.tx_type === 'debt') periodSalesNative += val
          if (t.tx_type === 'payment') periodPaymentsNative += val
        }
      })

      const previousBalNative = currentBalNative - periodSalesNative + periodPaymentsNative
      const diffNative = currentBalNative - previousBalNative
      const pct = previousBalNative !== 0 ? ((diffNative / Math.abs(previousBalNative)) * 100) : (currentBalNative !== 0 ? 100 : 0)

      const previousBalTry = getTryEquivalent(previousBalNative, custCurr)
      const diffTry = currentBalTry - previousBalTry

      return {
        id: c.id,
        name: c.name,
        currency: custCurr,
        currentBal: currentBalNative,
        currentBalTry,
        previousBal: previousBalNative,
        previousBalTry,
        diff: diffNative,
        diffTry,
        pct,
        periodSales: periodSalesNative,
        periodPayments: periodPaymentsNative
      }
    }).filter(c => Math.abs(c.currentBal) > 0.01 || Math.abs(c.previousBal) > 0.01)
      .sort((a, b) => b.currentBalTry - a.currentBalTry)
  }, [customers, customerTxs, isRestricted, effectiveCompanyId, cariCutoffDate, isMatch, rates])

  const supplierComparisonList = useMemo(() => {
    return suppliers.map(s => {
      const relevantTxs = supplierTxs.filter(t => t.supplier_id === s.id && isMatch(t.company_id))
      const suppCurr = s.currency || 'TRY'
      const suppRate = suppCurr === 'USD' ? (rates.USD || 34.25) : suppCurr === 'EUR' ? (rates.EUR || 37.80) : 1
      
      const currentBalNative = (!isRestricted && effectiveCompanyId === 'all')
        ? Number(s.balance || 0)
        : relevantTxs.reduce((acc, t) => {
            let val = Number(t.amount || 0)
            const txRate = Number(t.exchange_rate) || 1
            const txCurr = t.currency || 'TRY'
            if (suppCurr === 'USD') {
              if (txCurr === 'TRY') val = val / (txRate || suppRate)
              else if (txCurr === 'EUR') val = (val * (txRate || rates.EUR || 37.80)) / suppRate
            } else if (suppCurr === 'EUR') {
              if (txCurr === 'TRY') val = val / (txRate || suppRate)
              else if (txCurr === 'USD') val = (val * (txRate || rates.USD || 34.25)) / suppRate
            } else {
              if (txCurr !== 'TRY') val = val * txRate
            }
            return t.tx_type === 'debt' ? acc + val : acc - val
          }, 0)

      const currentBalTry = getTryEquivalent(currentBalNative, suppCurr)

      let periodPurchasesNative = 0
      let periodPaymentsNative = 0

      relevantTxs.forEach(t => {
        const txDate = t.tx_date || t.created_at?.substring(0, 10)
        if (txDate >= cariCutoffDate) {
          let val = Number(t.amount || 0)
          const txRate = Number(t.exchange_rate) || 1
          const txCurr = t.currency || 'TRY'
          if (suppCurr === 'USD') {
            if (txCurr === 'TRY') val = val / (txRate || suppRate)
            else if (txCurr === 'EUR') val = (val * (txRate || rates.EUR || 37.80)) / suppRate
          } else if (suppCurr === 'EUR') {
            if (txCurr === 'TRY') val = val / (txRate || suppRate)
            else if (txCurr === 'USD') val = (val * (txRate || rates.USD || 34.25)) / suppRate
          } else {
            if (txCurr !== 'TRY') val = val * txRate
          }
          if (t.tx_type === 'debt') periodPurchasesNative += val
          if (t.tx_type === 'payment') periodPaymentsNative += val
        }
      })

      const previousBalNative = currentBalNative - periodPurchasesNative + periodPaymentsNative
      const diffNative = currentBalNative - previousBalNative
      const pct = previousBalNative !== 0 ? ((diffNative / Math.abs(previousBalNative)) * 100) : (currentBalNative !== 0 ? 100 : 0)

      const previousBalTry = getTryEquivalent(previousBalNative, suppCurr)
      const diffTry = currentBalTry - previousBalTry

      return {
        id: s.id,
        name: s.company_name,
        currency: suppCurr,
        currentBal: currentBalNative,
        currentBalTry,
        previousBal: previousBalNative,
        previousBalTry,
        diff: diffNative,
        diffTry,
        pct,
        periodPurchases: periodPurchasesNative,
        periodPayments: periodPaymentsNative
      }
    }).filter(s => Math.abs(s.currentBal) > 0.01 || Math.abs(s.previousBal) > 0.01)
      .sort((a, b) => b.currentBalTry - a.currentBalTry)
  }, [suppliers, supplierTxs, isRestricted, effectiveCompanyId, cariCutoffDate, isMatch, rates])

  const comparisonSummary = useMemo(() => {
    const totalCustCurr = customerComparisonList.reduce((acc, c) => acc + c.currentBalTry, 0)
    const totalCustPrev = customerComparisonList.reduce((acc, c) => acc + c.previousBalTry, 0)
    const custDiff = totalCustCurr - totalCustPrev
    const custPct = totalCustPrev !== 0 ? (custDiff / Math.abs(totalCustPrev)) * 100 : 0

    const totalSuppCurr = supplierComparisonList.reduce((acc, s) => acc + s.currentBalTry, 0)
    const totalSuppPrev = supplierComparisonList.reduce((acc, s) => acc + s.previousBalTry, 0)
    const suppDiff = totalSuppCurr - totalSuppPrev
    const suppPct = totalSuppPrev !== 0 ? (suppDiff / Math.abs(totalSuppPrev)) * 100 : 0

    return {
      cust: { current: totalCustCurr, previous: totalCustPrev, diff: custDiff, pct: custPct },
      supp: { current: totalSuppCurr, previous: totalSuppPrev, diff: suppDiff, pct: suppPct },
      netCurrent: totalCustCurr - totalSuppCurr,
      netPrevious: totalCustPrev - totalSuppPrev
    }
  }, [customerComparisonList, supplierComparisonList])

  const filteredCariList = useMemo(() => {
    const list = cariTab === 'payables' ? supplierComparisonList : customerComparisonList
    if (!cariSearch) return list
    const q = cariSearch.toLowerCase()
    return list.filter(item => item.name.toLowerCase().includes(q))
  }, [cariTab, customerComparisonList, supplierComparisonList, cariSearch])

  // =====================================================================
  // --- SABİT GİDERLER & KREDİ TAKSİTLERİ VADE VE GEÇMİŞ DÖNEM TESPİTİ ---
  // =====================================================================
  const currentMonthDate = useMemo(() => new Date(), [])
  const currentYearMonth = `${currentMonthDate.getFullYear()}-${String(currentMonthDate.getMonth() + 1).padStart(2, '0')}`
  const currentMonthName = currentMonthDate.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })
  const currentDay = currentMonthDate.getDate()
  const todayMidnight = useMemo(() => new Date(currentMonthDate.getFullYear(), currentMonthDate.getMonth(), currentMonthDate.getDate()), [currentMonthDate])

  const getEffectiveDueDay = (dueDay: number, date: Date = currentMonthDate): number => {
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
    if (dueDay === 0 || !dueDay || dueDay > 31) {
      return lastDay
    }
    return Math.min(dueDay, lastDay)
  }

  // 1. Bu ayın tüm vadeleri (Sabit Giderler + Kredi Taksitleri)
  const currentMonthDuesList = useMemo(() => {
    type DueItem = {
      id: string
      type: 'recurring' | 'loan' | 'settlement'
      title: string
      subtitle: string
      companyId: string | null
      effectiveDueDay: number
      diffDays: number
      amount: number
      currency: string
      amountTRY: number
      isPaid: boolean
      paidDate?: string | null
      linkUrl: string
      linkText: string
      badgeLabel?: string
      expenseId?: string
      cardId?: string
      cardName?: string
    }

    const items: DueItem[] = []

    // A) Sabit Gider Şablonları
    const matchedTemplates = recurringTemplates.filter(t => isMatch(t.company_id))
    matchedTemplates.forEach(tmpl => {
      // Takip başlangıç ayı kontrolü: Eğer şablonda başlangıç ayı tanımlıysa ve bu aydan sonraysa (örn: 2026-10 > 2026-09), bu ay takibi yapılmaz
      const startMonthKey = tmpl.start_month ? tmpl.start_month.substring(0, 7) : null
      if (startMonthKey && startMonthKey > currentYearMonth) return

      // Başlangıç ayı tanımlı değilse ve oluşturulma ayı bu aydan sonraysa atla
      const createdMonth = tmpl.created_at ? tmpl.created_at.substring(0, 7) : currentYearMonth
      if (!startMonthKey && createdMonth > currentYearMonth) return

      // Kullanıcı tarafından silinmiş / yok sayılmış ay ise atla
      if (tmpl.skipped_months?.includes(currentYearMonth)) return

      const matchedExpense = expenses.find(e => {
        const txD = e.tx_date || e.created_at?.substring(0, 10)
        if (!txD || getExpensePeriodKey(txD, e.description) !== currentYearMonth) return false
        if (e.transfer_id && e.transfer_id.includes(tmpl.id)) return true
        if (e.description?.toLowerCase().includes(tmpl.title.toLowerCase())) return true
        if (e.company_id === tmpl.company_id && e.category_id === tmpl.category_id && Math.abs(e.amount - tmpl.amount) < 0.01) return true
        if (e.company_id === tmpl.company_id && Math.abs(e.amount - tmpl.amount) < 0.01) return true
        return false
      })

      const isPaid = !!matchedExpense
      const effectiveDueDay = getEffectiveDueDay(tmpl.due_day, currentMonthDate)
      const diffDays = effectiveDueDay - currentDay
      const amountTRY = getTryEquivalent(tmpl.amount, tmpl.currency)

      items.push({
        id: `rec_${tmpl.id}`,
        type: 'recurring',
        title: tmpl.title,
        subtitle: tmpl.note || 'Sabit Gider',
        companyId: tmpl.company_id,
        effectiveDueDay,
        diffDays,
        amount: tmpl.amount,
        currency: tmpl.currency,
        amountTRY,
        isPaid,
        paidDate: matchedExpense?.tx_date || matchedExpense?.created_at || null,
        linkUrl: '/expenses',
        linkText: isPaid ? 'İncele →' : 'Öde →'
      })
    })

    // B) Kredi Taksitleri (Aktif kredilerin bu aya ait taksitleri)
    filteredLoans.forEach(l => {
      if (!l.installments_plan || !Array.isArray(l.installments_plan)) return
      l.installments_plan.forEach((inst: any) => {
        if (!inst.due_date || !inst.due_date.startsWith(currentYearMonth)) return
        const [y, m, d] = inst.due_date.split('-').map(Number)
        const instDate = new Date(y, m - 1, d)
        const diffDays = Math.round((instDate.getTime() - todayMidnight.getTime()) / (1000 * 60 * 60 * 24))
        const isPaid = inst.status === 'paid'
        const amount = Number(inst.total_amount || 0)
        const amountTRY = getTryEquivalent(amount, l.currency || 'TRY')

        items.push({
          id: `loan_${l.id}_${inst.installment_no}`,
          type: 'loan',
          title: `${l.bank_name} - ${l.loan_name}`,
          subtitle: `Taksit ${inst.installment_no}/${l.installments_plan.length} • Anapara: ${formatMoney(inst.principal_amount).formatted}`,
          companyId: l.company_id,
          effectiveDueDay: d,
          diffDays,
          amount,
          currency: l.currency || 'TRY',
          amountTRY,
          isPaid,
          paidDate: inst.payment_date || null,
          linkUrl: '/bank-loans',
          linkText: isPaid ? 'İncele →' : 'Taksit Öde →',
          badgeLabel: `Taksit ${inst.installment_no}`
        })
      })
    })

    // C) Ortak / Başka Kartla Ödenen Şirket Giderleri (Mahsup / Merkeze Virman Bekleyenler)
    expenses.forEach(exp => {
      if (!exp.company_id) return
      if (!isMatch(exp.company_id)) return
      if (exp.payment_source_type !== 'card' || !exp.payment_source_id) return

      const card = cards.find(c => c.id === exp.payment_source_id)
      if (!card) return
      if (!needsCardSettlement(exp.company_id, card, banks, cashes)) return

      const settlementTx = cardTxs.find(tx => (tx.transfer_id === `EXP-SETTLE-${exp.id}` || tx.description?.includes(`[EXP-SETTLE-${exp.id}]`)) && tx.tx_type === 'payment')
      const isPaid = !!settlementTx || settledTransferKeys.has(`EXP-SETTLE-${exp.id}`)

      const cardCutoff = card.cutoff_day || 1
      const effectiveDueDay = getEffectiveDueDay(cardCutoff, currentMonthDate)
      const diffDays = effectiveDueDay - currentDay
      const amount = Number(exp.amount) || 0
      const curr = exp.currency || 'TRY'
      const amountTRY = getTryEquivalent(amount, curr)
      const comp = companies.find(c => c.id === exp.company_id)

      const expDate = exp.tx_date || exp.created_at?.substring(0, 10)
      const isCurrentMonthExp = expDate?.startsWith(currentYearMonth)

      if (isCurrentMonthExp || isPaid) {
        items.push({
          id: `settle_${exp.id}`,
          type: 'settlement',
          title: `Kart Mahsubu: ${exp.description || 'Gider / Vergi'}`,
          subtitle: `${comp?.name || 'Şirket'} • ${card.name} ile ödendi • ${isPaid ? 'Merkeze Virmanlandı' : 'Merkeze Virman Bekliyor'}`,
          companyId: exp.company_id,
          effectiveDueDay,
          diffDays,
          amount,
          currency: curr,
          amountTRY,
          isPaid,
          paidDate: settlementTx?.tx_date || null,
          linkUrl: '#',
          linkText: isPaid ? 'Ödendi ✓' : 'Merkeze Virmanla →',
          badgeLabel: 'Kart Mahsubu',
          expenseId: exp.id,
          cardId: card.id,
          cardName: card.name
        })
      }
    })

    return items.sort((a, b) => {
      if (a.isPaid && !b.isPaid) return 1
      if (!a.isPaid && b.isPaid) return -1
      return a.diffDays - b.diffDays
    })
  }, [recurringTemplates, expenses, banks, cashes, filteredLoans, cards, cardTxs, settledTransferKeys, currentYearMonth, currentDay, currentMonthDate, todayMidnight, isMatch, rates])

  // 2. Geçmiş aylardan sarkan ödenmemişler (Sabit Giderler + Kredi Taksitleri)
  const pastUnpaidDuesList = useMemo(() => {
    type PastDueItem = {
      id: string
      type: 'recurring' | 'loan' | 'settlement'
      title: string
      subtitle: string
      monthLabel: string
      amount: number
      currency: string
      amountTRY: number
      daysOverdue: number
      companyId: string | null
      linkUrl: string
      linkText: string
      expenseId?: string
      cardId?: string
      cardName?: string
    }

    const list: PastDueItem[] = []
    const now = new Date()

    // A) Sabit Giderler Geçmiş Ay Kontrolü
    const matchedTemplates = recurringTemplates.filter(t => isMatch(t.company_id))
    for (let i = 1; i <= 3; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
      const mKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      const mLabel = d.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })
      const lastDayOfPastMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()

      matchedTemplates.forEach(tmpl => {
        const startMonthKey = tmpl.start_month ? tmpl.start_month.substring(0, 7) : null
        if (startMonthKey && mKey < startMonthKey) return
        const createdMonth = tmpl.created_at ? tmpl.created_at.substring(0, 7) : currentYearMonth
        if (!startMonthKey && mKey < createdMonth) return

        // Kullanıcı tarafından silinmiş / yok sayılmış ay ise atla
        if (tmpl.skipped_months?.includes(mKey)) return

        const isPaidInPastMonth = expenses.some(e => {
          const txD = e.tx_date || e.created_at?.substring(0, 10)
          if (!txD || getExpensePeriodKey(txD, e.description) !== mKey) return false
          if (e.transfer_id && e.transfer_id.includes(tmpl.id)) return true
          if (e.description?.toLowerCase().includes(tmpl.title.toLowerCase())) return true
          if (e.company_id === tmpl.company_id && e.category_id === tmpl.category_id && Math.abs(e.amount - tmpl.amount) < 0.01) return true
          if (e.company_id === tmpl.company_id && Math.abs(e.amount - tmpl.amount) < 0.01) return true
          return false
        })

        if (!isPaidInPastMonth) {
          const effDueDay = tmpl.due_day === 0 ? lastDayOfPastMonth : Math.min(tmpl.due_day, lastDayOfPastMonth)
          const pastDueDate = new Date(d.getFullYear(), d.getMonth(), effDueDay)
          const diffMs = now.getTime() - pastDueDate.getTime()
          const daysOverdue = Math.max(1, Math.floor(diffMs / (1000 * 60 * 60 * 24)))

          list.push({
            id: `past_rec_${tmpl.id}_${mKey}`,
            type: 'recurring',
            title: tmpl.title,
            subtitle: tmpl.note || 'Sabit Gider',
            monthLabel: mLabel,
            amount: tmpl.amount,
            currency: tmpl.currency,
            amountTRY: getTryEquivalent(tmpl.amount, tmpl.currency),
            daysOverdue,
            companyId: tmpl.company_id,
            linkUrl: '/expenses',
            linkText: 'Hızlı Öde →'
          })
        }
      })
    }

    // B) Kredi Taksitleri Geçmiş Ay Kontrolü
    filteredLoans.forEach(l => {
      if (!l.installments_plan || !Array.isArray(l.installments_plan)) return
      l.installments_plan.forEach((inst: any) => {
        if (!inst.due_date || inst.status === 'paid') return
        if (inst.due_date < `${currentYearMonth}-01`) {
          const [y, m, d] = inst.due_date.split('-').map(Number)
          const instDate = new Date(y, m - 1, d)
          const diffMs = now.getTime() - instDate.getTime()
          const daysOverdue = Math.max(1, Math.floor(diffMs / (1000 * 60 * 60 * 24)))
          const mLabel = instDate.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })

          list.push({
            id: `past_loan_${l.id}_${inst.installment_no}`,
            type: 'loan',
            title: `${l.bank_name} - ${l.loan_name}`,
            subtitle: `Taksit ${inst.installment_no}/${l.installments_plan.length}`,
            monthLabel: mLabel,
            amount: Number(inst.total_amount || 0),
            currency: l.currency || 'TRY',
            amountTRY: getTryEquivalent(Number(inst.total_amount || 0), l.currency || 'TRY'),
            daysOverdue,
            companyId: l.company_id,
            linkUrl: '/bank-loans',
            linkText: 'Taksit Öde →'
          })
        }
      })
    })

    // C) Geçmiş Dönemden Kalan Ortak Kart Mahsupları
    expenses.forEach(exp => {
      if (!exp.company_id) return
      if (!isMatch(exp.company_id)) return
      if (exp.payment_source_type !== 'card' || !exp.payment_source_id) return

      const card = cards.find(c => c.id === exp.payment_source_id)
      if (!card) return
      if (!needsCardSettlement(exp.company_id, card, banks, cashes)) return

      const expDate = exp.tx_date || exp.created_at?.substring(0, 10)
      if (!expDate || expDate >= `${currentYearMonth}-01`) return

      const settlementTx = cardTxs.find(tx => (tx.transfer_id === `EXP-SETTLE-${exp.id}` || tx.description?.includes(`[EXP-SETTLE-${exp.id}]`)) && tx.tx_type === 'payment')
      if (settlementTx || settledTransferKeys.has(`EXP-SETTLE-${exp.id}`)) return

      const [y, m, d] = expDate.split('-').map(Number)
      const eDate = new Date(y, m - 1, d)
      const diffMs = now.getTime() - eDate.getTime()
      const daysOverdue = Math.max(1, Math.floor(diffMs / (1000 * 60 * 60 * 24)))
      const mLabel = eDate.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })
      const comp = companies.find(c => c.id === exp.company_id)
      const amount = Number(exp.amount) || 0
      const curr = exp.currency || 'TRY'

      list.push({
        id: `past_settle_${exp.id}`,
        type: 'settlement',
        title: `Kart Mahsubu: ${exp.description || 'Gider / Vergi'}`,
        subtitle: `${comp?.name || 'Şirket'} • ${card.name} ile ödendi • Merkeze Virman Bekliyor`,
        monthLabel: mLabel,
        amount,
        currency: curr,
        amountTRY: getTryEquivalent(amount, curr),
        daysOverdue,
        companyId: exp.company_id,
        linkUrl: '#',
        linkText: 'Merkeze Virmanla →',
        expenseId: exp.id,
        cardId: card.id,
        cardName: card.name
      })
    })

    return list.sort((a, b) => b.daysOverdue - a.daysOverdue)
  }, [recurringTemplates, expenses, banks, cashes, filteredLoans, cards, cardTxs, settledTransferKeys, currentYearMonth, isMatch, rates])

  const filteredCurrentMonthDues = useMemo(() => {
    if (duesTypeFilter === 'all') return currentMonthDuesList
    return currentMonthDuesList.filter(d => d.type === duesTypeFilter)
  }, [currentMonthDuesList, duesTypeFilter])

  const duesTotalBudgetTRY = currentMonthDuesList.reduce((acc, r) => acc + r.amountTRY, 0)
  const duesPaidTotalTRY = currentMonthDuesList.filter(r => r.isPaid).reduce((acc, r) => acc + r.amountTRY, 0)
  const duesPendingTotalTRY = duesTotalBudgetTRY - duesPaidTotalTRY
  const duesPaidCount = currentMonthDuesList.filter(r => r.isPaid).length
  const duesTotalCount = currentMonthDuesList.length
  const pastUnpaidTotalTRY = pastUnpaidDuesList.reduce((acc, p) => acc + p.amountTRY, 0)

  const loanDuesCount = currentMonthDuesList.filter(d => d.type === 'loan').length
  const recurringDuesCount = currentMonthDuesList.filter(d => d.type === 'recurring').length
  const settlementDuesCount = currentMonthDuesList.filter(d => d.type === 'settlement').length

  // Alt Alan: Son İşlemler Filtrelenmiş Liste
  const filteredRecentTransactions = useMemo(() => {
    return allTimelineItems.filter(tx => {
      const matchesModule = recentModuleFilter === 'all' || tx.module === recentModuleFilter
      const matchesSearch = !recentSearch || tx.description.toLowerCase().includes(recentSearch.toLowerCase())
      return matchesModule && matchesSearch
    }).slice(0, 40)
  }, [allTimelineItems, recentModuleFilter, recentSearch])

  return (
    <div className="space-y-4 pb-8 max-w-[1600px] mx-auto">
      
      <div style={{ animation: 'fadeInUp 0.4s both 0.05s' }} className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 bg-[#0d1322] border border-slate-800/80 px-4 py-3 rounded-xl shadow-lg relative overflow-hidden">
        <div className="absolute top-0 right-0 w-64 h-full bg-gradient-to-l from-indigo-500/5 to-transparent pointer-events-none" />
        
        <div className="flex flex-col md:flex-row items-start md:items-center gap-3 w-full md:w-auto">
          <div>
            <h1 className="text-base lg:text-lg font-black text-white flex items-center gap-2">
              <LayoutDashboard className="text-indigo-400" size={20} /> Finansal Genel Durum
            </h1>
          </div>
          <div className="h-4 w-px bg-slate-800 hidden md:block" />
          <div className="flex items-center gap-2 bg-[#070b14] border border-indigo-500/30 px-2.5 py-1.5 rounded-lg shadow-inner hover:border-indigo-500/60 transition-colors">
            <Filter size={13} className="text-indigo-400 shrink-0" />
            {(!isAdmin && profile?.allowed_companies && profile.allowed_companies.length === 1) ? (
              <span className="text-white text-xs font-bold px-1 flex items-center gap-1.5">
                <Building2 size={13} className="text-indigo-400" />
                {visibleCompanies[0]?.name || 'Bağlı Şirket'}
                <span className="text-[9px] bg-indigo-500/20 text-indigo-300 px-1.5 py-0.5 rounded border border-indigo-500/40 flex items-center gap-1">
                  <Lock size={9} /> Kilitli
                </span>
              </span>
            ) : (
              <select
                value={selectedCompanyId}
                onChange={(e) => {
                  const val = e.target.value
                  setSelectedCompanyId(val)
                  setGlobalCompanyId(val)
                }}
                className="bg-transparent text-white text-xs font-bold focus:outline-none cursor-pointer pr-2"
              >
                {isAdmin && (
                  <>
                    <option value="all" className="bg-[#0f172a] text-white">🌍 Holding (Tüm Sistem Özeti)</option>
                    <option value="common" className="bg-[#0f172a] text-white">🌐 Ortak / Bağımsız Varlıklar</option>
                  </>
                )}
                {selectedCompanyIds && selectedCompanyIds.length > 1 && (
                  <option value="multiple" className="bg-[#0f172a] text-cyan-300 font-bold">
                    ✨ Çoklu Merkez ({selectedCompanyIds.length} Merkez Seçili)
                  </option>
                )}
                {visibleCompanies.filter(c => !c.is_personal).length > 0 && (
                  <optgroup label="Ticari Şirketler" className="bg-[#070b14] text-slate-400 font-bold">
                    {visibleCompanies.filter(c => !c.is_personal).map(c => (
                      <option key={c.id} value={c.id} className="text-slate-200 font-medium">{c.name}</option>
                    ))}
                  </optgroup>
                )}
                {isAdmin && visibleCompanies.filter(c => c.is_personal).length > 0 && (
                  <optgroup label="Şahsi Merkezler" className="bg-[#070b14] text-slate-400 font-bold">
                    {visibleCompanies.filter(c => c.is_personal).map(c => (
                      <option key={c.id} value={c.id} className="text-slate-200 font-medium">{c.name}</option>
                    ))}
                  </optgroup>
                )}
              </select>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 bg-[#070b14]/70 border border-slate-800/80 px-3.5 py-1.5 rounded-xl w-full md:w-auto justify-between md:justify-end">
          <div className="flex items-center gap-1.5">
            <Sparkles size={13} className={netFinancialPosition >= 0 ? 'text-emerald-400' : 'text-rose-400'} />
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">NET FİNANSAL DURUM</span>
          </div>
          <div className="font-mono flex items-baseline">
            <span className={`text-base lg:text-lg font-black ${netFinancialPosition >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{loading ? '...' : formatMoney(netFinancialPosition, 'TRY').integerPart}</span>
            <span className={`text-xs font-bold ${netFinancialPosition >= 0 ? 'text-emerald-400/80' : 'text-rose-400/80'}`}>{loading ? '' : `,${formatMoney(netFinancialPosition, 'TRY').decimalPart}₺`}</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* SOL 2 KOLON: P&L VE STOK DEĞER ANALİZİ SEKMELERİ */}
          <div style={{ animation: 'fadeInUp 0.5s both 0.15s' }} className="lg:col-span-2 bg-[#0d1322] border border-slate-800/80 rounded-xl p-4 shadow-xl relative overflow-visible flex flex-col h-full min-h-[616px] justify-between">
            <div className={`absolute top-0 left-0 h-1 w-full rounded-t-xl transition-all duration-300 ${
              analyticsTab === 'pnl'
                ? 'bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-500'
                : 'bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500'
            }`} />
            
            <div>
              {/* ÜST BAŞLIK, SEKME SEÇİCİ VE FİLTRELER */}
              <div className="flex flex-wrap justify-between items-center gap-2 mb-3 shrink-0">
                {/* ANA SEKME SEÇİCİ */}
                <div className="flex items-center bg-[#070b14] border border-slate-800/80 rounded-lg p-0.5 text-xs font-bold shadow-xs">
                  <button
                    type="button"
                    onClick={() => setAnalyticsTab('pnl')}
                    className={`flex items-center gap-1.5 px-3 py-1 rounded-md transition-all cursor-pointer ${
                      analyticsTab === 'pnl'
                        ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                    }`}
                  >
                    <BarChart4 size={14} className={analyticsTab === 'pnl' ? 'text-white' : 'text-indigo-400'} />
                    <span>Kâr / Zarar (P&L)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAnalyticsTab('stock')}
                    className={`flex items-center gap-1.5 px-3 py-1 rounded-md transition-all cursor-pointer ${
                      analyticsTab === 'stock'
                        ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-sm'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                    }`}
                  >
                    <Package size={14} className={analyticsTab === 'stock' ? 'text-white' : 'text-emerald-400'} />
                    <span>Stok & Depo Değeri</span>
                  </button>
                </div>

                {/* SAĞ TARAF KONTROLLERİ: DEPO SEÇİCİ (Sadece Stok Sekmesi) + PERİYOT SEÇİCİ */}
                <div className="flex flex-wrap items-center gap-2">
                  {analyticsTab === 'stock' && (
                    <div className="flex items-center gap-1.5 bg-[#070b14] border border-slate-800 rounded-lg px-2 py-0.5 text-[10px]">
                      <span className="text-slate-400 font-bold flex items-center gap-1">
                        <Building size={11} className="text-emerald-400" /> Depo:
                      </span>
                      <select
                        value={selectedStockWhId}
                        onChange={(e) => setSelectedStockWhId(e.target.value)}
                        className="bg-transparent text-white font-bold focus:outline-none cursor-pointer py-0.5 text-[10px]"
                      >
                        <option value="all" className="bg-[#0f172a] text-white">
                          Tüm Depolar ({filteredWarehouses.length})
                        </option>
                        {filteredWarehouses.map(w => (
                          <option key={w.id} value={w.id} className="bg-[#0f172a] text-white">
                            {w.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Periyot Seçici: Günlük, Haftalık, Aylık */}
                  <div className="flex items-center bg-[#070b14] border border-slate-800 rounded p-0.5 text-[9px] font-bold">
                    <button
                      onClick={() => setPnlPeriod('daily')}
                      className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                        pnlPeriod === 'daily'
                          ? (analyticsTab === 'stock' ? 'bg-emerald-600 text-white shadow-xs' : 'bg-indigo-600 text-white shadow-xs')
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Günlük ({pnlPeriod === 'daily' ? (analyticsTab === 'stock' ? stockValuationData.points.length : pnlData.points.length) : new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate()} Gün)
                    </button>
                    <button
                      onClick={() => setPnlPeriod('weekly')}
                      className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                        pnlPeriod === 'weekly'
                          ? (analyticsTab === 'stock' ? 'bg-emerald-600 text-white shadow-xs' : 'bg-indigo-600 text-white shadow-xs')
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Haftalık (16 Hafta)
                    </button>
                    <button
                      onClick={() => setPnlPeriod('monthly')}
                      className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                        pnlPeriod === 'monthly'
                          ? (analyticsTab === 'stock' ? 'bg-emerald-600 text-white shadow-xs' : 'bg-indigo-600 text-white shadow-xs')
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Aylık (12 Ay)
                    </button>
                  </div>
                </div>
              </div>

              {analyticsTab === 'pnl' ? (
                <>
                  {/* --- SEKME 1: P&L 5'Lİ KPI SAYAÇLARI --- */}
                  <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4 shrink-0">
                    <div className="bg-[#070b14]/80 border border-slate-800/60 p-3 rounded-lg shadow-inner transition-transform hover:-translate-y-0.5">
                      <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider mb-0.5">
                        {pnlPeriod === 'daily' ? 'Bugünkü Ciro' : pnlPeriod === 'weekly' ? 'Bu Haftaki Ciro' : 'Bu Ayki Ciro'}
                      </p>
                      <div className="text-sm font-black font-mono text-blue-400">{formatMoney(pnlData.currPoint.revenue, 'TRY').formatted}</div>
                      {pnlData.currPoint.interestRev > 0 && (
                        <div className="text-[8.5px] text-emerald-400 font-mono font-medium">
                          +{formatMoney(pnlData.currPoint.interestRev, 'TRY').formatted} Faiz
                        </div>
                      )}
                      <div className={`flex items-center gap-1 text-[9px] font-bold mt-1.5 ${pnlData.revenueTrend.isUp ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {pnlData.revenueTrend.isUp ? <ArrowUpRightFromSquare size={9}/> : <ArrowDownRightFromSquare size={9}/>} % {pnlData.revenueTrend.percent.toFixed(1)} {pnlData.revenueTrend.isUp ? 'Artış' : 'Düşüş'}
                      </div>
                    </div>
                    <div className="bg-[#070b14]/80 border border-slate-800/60 p-3 rounded-lg shadow-inner transition-transform hover:-translate-y-0.5">
                        <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider mb-0.5">
                          {pnlPeriod === 'daily' ? 'Günlük SMM & Mlyt.' : pnlPeriod === 'weekly' ? 'Haftalık SMM & Mlyt.' : 'Bu Ayki SMM & Mlyt.'}
                        </p>
                        <div className="text-sm font-black font-mono text-orange-400">{formatMoney(pnlData.currPoint.cost, 'TRY').formatted}</div>
                    </div>
                    <div className="bg-[#070b14]/80 border border-slate-800/60 p-3 rounded-lg shadow-inner transition-transform hover:-translate-y-0.5">
                        <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider mb-0.5">
                          {pnlPeriod === 'daily' ? 'Günlük İşletme Gid.' : pnlPeriod === 'weekly' ? 'Haftalık İşletme Gid.' : 'Bu Ayki İşletme Gid.'}
                        </p>
                        <div className="text-sm font-black font-mono text-purple-400">{formatMoney(pnlData.currPoint.expense, 'TRY').formatted}</div>
                    </div>
                    
                    {/* MAĞAZA POS KARI KARTI */}
                    <div className="bg-cyan-950/20 border border-cyan-500/30 p-3 rounded-lg shadow-inner transition-transform hover:-translate-y-0.5">
                        <p className="text-[9px] text-cyan-400/90 font-bold uppercase tracking-wider mb-0.5">
                          {pnlPeriod === 'daily' ? 'Bugünkü Mağaza Kârı' : pnlPeriod === 'weekly' ? 'Bu Haftaki Mağaza Kârı' : 'Bu Ayki Mağaza Kârı'}
                        </p>
                        <div className="text-sm font-black font-mono text-cyan-400">{formatMoney(pnlData.currPoint.posProfit, 'TRY').formatted}</div>
                        <div className={`flex items-center gap-1 text-[9px] font-bold mt-1.5 ${pnlData.posProfitTrend.isUp ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {pnlData.posProfitTrend.isUp ? <ArrowUpRightFromSquare size={9}/> : <ArrowDownRightFromSquare size={9}/>} % {pnlData.posProfitTrend.percent.toFixed(1)} {pnlData.posProfitTrend.isUp ? 'Artış' : 'Düşüş'}
                        </div>
                    </div>

                    <div className="bg-emerald-950/20 border border-emerald-500/30 p-3 rounded-lg shadow-inner transition-transform hover:-translate-y-0.5">
                        <p className="text-[9px] text-emerald-400/90 font-bold uppercase tracking-wider mb-0.5">
                          {pnlPeriod === 'daily' ? 'Bugünkü Net Kâr' : pnlPeriod === 'weekly' ? 'Bu Haftaki Net Kâr' : 'Bu Ayki Net Ticari Kâr'}
                        </p>
                        <div className={`text-sm font-black font-mono ${pnlData.currPoint.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {formatMoney(pnlData.currPoint.profit, 'TRY').formatted}
                        </div>
                        <div className={`flex items-center gap-1 text-[9px] font-bold mt-1.5 ${pnlData.profitTrend.isUp ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {pnlData.profitTrend.isUp ? <ArrowUpRightFromSquare size={9}/> : <ArrowDownRightFromSquare size={9}/>} % {pnlData.profitTrend.percent.toFixed(1)} {pnlData.profitTrend.isUp ? 'Artış' : 'Düşüş'}
                        </div>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* --- SEKME 2: STOK DEĞERİ 5'Lİ KPI SAYAÇLARI --- */}
                  <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4 shrink-0">
                    {/* 1. GÜNCEL STOK DEĞERİ */}
                    <div className="bg-[#070b14]/80 border border-slate-800/60 p-3 rounded-lg shadow-inner transition-transform hover:-translate-y-0.5">
                      <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider mb-0.5">
                        Güncel Stok Değeri
                      </p>
                      <div className="text-sm font-black font-mono text-emerald-400">
                        {formatMoney(stockValuationData.currentValuation, 'TRY').formatted}
                      </div>
                      <div className="text-[9px] text-slate-400 font-bold truncate mt-1.5" title={stockValuationData.targetWhName}>
                        {stockValuationData.targetWhName}
                      </div>
                    </div>

                    {/* 2. DÖNEM BAŞI DEĞERİ */}
                    <div className="bg-[#070b14]/80 border border-slate-800/60 p-3 rounded-lg shadow-inner transition-transform hover:-translate-y-0.5">
                      <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider mb-0.5">
                        {pnlPeriod === 'daily' ? 'Ay Başı Değer' : pnlPeriod === 'weekly' ? '16 Hafta Önce' : '12 Ay Önce'}
                      </p>
                      <div className="text-sm font-black font-mono text-slate-300">
                        {formatMoney(stockValuationData.periodStartValuation, 'TRY').formatted}
                      </div>
                      <div className="text-[9px] text-slate-500 font-bold mt-1.5">
                        Başlangıç Envanteri
                      </div>
                    </div>

                    {/* 3. DEĞER TRENDİ (ARTIYOR MU AZALIYOR MU?) */}
                    <div className={`p-3 rounded-lg shadow-inner transition-transform hover:-translate-y-0.5 border ${
                      stockValuationData.totalChange >= 0
                        ? 'bg-emerald-950/20 border-emerald-500/30'
                        : 'bg-rose-950/20 border-rose-500/30'
                    }`}>
                      <p className={`text-[9px] font-bold uppercase tracking-wider mb-0.5 ${
                        stockValuationData.totalChange >= 0 ? 'text-emerald-400/90' : 'text-rose-400/90'
                      }`}>
                        Değer Değişimi & Trend
                      </p>
                      <div className={`text-sm font-black font-mono ${
                        stockValuationData.totalChange >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}>
                        {stockValuationData.totalChange >= 0 ? '+' : ''}{formatMoney(stockValuationData.totalChange, 'TRY').formatted}
                      </div>
                      <div className={`flex items-center gap-1 text-[9px] font-bold mt-1.5 ${
                        stockValuationData.totalChange >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}>
                        {stockValuationData.totalChange >= 0 ? <TrendingUp size={11}/> : <TrendingDown size={11}/>}
                        %{stockValuationData.changePercent.toFixed(1)} {stockValuationData.totalChange >= 0 ? 'Değer Artıyor' : 'Değer Azalıyor'}
                      </div>
                    </div>

                    {/* 4. DÖNEM İÇİ GİRİŞLER */}
                    <div className="bg-[#070b14]/80 border border-slate-800/60 p-3 rounded-lg shadow-inner transition-transform hover:-translate-y-0.5">
                      <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider mb-0.5">
                        {pnlPeriod === 'daily' ? 'Ay İçi Giriş (+)' : pnlPeriod === 'weekly' ? '16 Hf. Giriş (+)' : 'Yıllık Giriş (+)'}
                      </p>
                      <div className="text-sm font-black font-mono text-cyan-400">
                        {formatMoney(stockValuationData.totalIn, 'TRY').formatted}
                      </div>
                      <div className="text-[9px] text-cyan-400/80 font-bold mt-1.5 flex items-center gap-1">
                        <ArrowUpRight size={10} /> Alım / Yeni Giriş
                      </div>
                    </div>

                    {/* 5. DÖNEM İÇİ ÇIKIŞLAR */}
                    <div className="bg-[#070b14]/80 border border-slate-800/60 p-3 rounded-lg shadow-inner transition-transform hover:-translate-y-0.5">
                      <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider mb-0.5">
                        {pnlPeriod === 'daily' ? 'Ay İçi Çıkış (-)' : pnlPeriod === 'weekly' ? '16 Hf. Çıkış (-)' : 'Yıllık Çıkış (-)'}
                      </p>
                      <div className="text-sm font-black font-mono text-orange-400">
                        {formatMoney(stockValuationData.totalOut, 'TRY').formatted}
                      </div>
                      <div className="text-[9px] text-orange-400/80 font-bold mt-1.5 flex items-center gap-1">
                        <ArrowDownLeft size={10} /> Satış / SMM / Çıkış
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

            {analyticsTab === 'pnl' ? (
              <>
                {/* --- ORTA: P&L DİNAMİK ÇUBUK GRAFİĞİ --- */}
                <div className="pt-3 border-t border-slate-800/60 flex-1 flex items-end min-h-[160px] pb-2">
                  <div className={`flex items-end h-full w-full ${pnlPeriod === 'daily' ? 'gap-0.5 sm:gap-1' : 'gap-1 sm:gap-1.5 md:gap-2'}`}>
                    {pnlData.points.map((pt, ptIdx) => {
                      const totalOut = pt.cost + pt.expense
                      const revHeight = Math.max((pt.revenue / pnlData.maxVal) * 100, 2)
                      const outHeight = Math.max((totalOut / pnlData.maxVal) * 100, 2)
                      const isPointHovered = hoveredChartPointKey === pt.key
                      const openDetailOnLeft = ptIdx >= Math.floor(pnlData.points.length * 0.55)
                      const tooltipPosClass =
                        ptIdx <= 2
                          ? 'left-0'
                          : ptIdx >= pnlData.points.length - 3
                            ? 'right-0'
                            : 'left-1/2 -translate-x-1/2'

                      const activeMetricConfig = (() => {
                        if (!isPointHovered || !hoveredChartMetric) return null
                        if (hoveredChartMetric === 'revenue') {
                          return {
                            title: 'Ciro / Gelir Dökümü',
                            colorText: 'text-blue-400',
                            borderColor: 'border-blue-500/40',
                            badgeBg: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
                            total: pt.revenue,
                            items: [...pt.revenueDetails].sort((a, b) => b.amount - a.amount)
                          }
                        }
                        if (hoveredChartMetric === 'cost') {
                          return {
                            title: 'Satış Maliyeti (SMM) Dökümü',
                            colorText: 'text-orange-400',
                            borderColor: 'border-orange-500/40',
                            badgeBg: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
                            total: pt.cost,
                            items: [...pt.costDetails].sort((a, b) => b.amount - a.amount)
                          }
                        }
                        if (hoveredChartMetric === 'expense') {
                          return {
                            title: 'İşletme Giderleri Dökümü',
                            colorText: 'text-purple-400',
                            borderColor: 'border-purple-500/40',
                            badgeBg: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
                            total: pt.expense,
                            items: [...pt.expenseDetails].sort((a, b) => b.amount - a.amount)
                          }
                        }
                        if (hoveredChartMetric === 'posProfit') {
                          return {
                            title: 'Mağaza (POS) Kâr Dökümü',
                            colorText: 'text-cyan-400',
                            borderColor: 'border-cyan-500/40',
                            badgeBg: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
                            total: pt.posProfit,
                            items: [...pt.posProfitDetails].sort((a, b) => b.amount - a.amount)
                          }
                        }
                        if (hoveredChartMetric === 'subProfit') {
                          return {
                            title: 'Abonelik (tvghost) Kâr Dökümü',
                            colorText: 'text-indigo-400',
                            borderColor: 'border-indigo-500/40',
                            badgeBg: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
                            total: pt.subProfit,
                            items: [...pt.subProfitDetails].sort((a, b) => b.amount - a.amount)
                          }
                        }
                        if (hoveredChartMetric === 'jobProfit') {
                          return {
                            title: 'Diğer İşler Kâr Dökümü',
                            colorText: 'text-amber-400',
                            borderColor: 'border-amber-500/40',
                            badgeBg: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
                            total: pt.jobProfit,
                            items: [...pt.jobProfitDetails].sort((a, b) => b.amount - a.amount)
                          }
                        }
                        if (hoveredChartMetric === 'interest') {
                          return {
                            title: 'Faiz & Finansman Dökümü',
                            colorText: 'text-emerald-400',
                            borderColor: 'border-emerald-500/40',
                            badgeBg: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
                            total: pt.interestRev,
                            items: [...pt.interestDetails].sort((a, b) => b.amount - a.amount)
                          }
                        }
                        return null
                      })()

                      return (
                        <div
                          key={pt.key}
                          onMouseEnter={() => {
                            setHoveredChartPointKey(pt.key)
                          }}
                          onMouseLeave={() => {
                            setHoveredChartPointKey(prev => (prev === pt.key ? null : prev))
                            setHoveredChartMetric(null)
                          }}
                          className="flex-1 flex flex-col justify-end items-center gap-1 group relative h-full min-w-0"
                        >
                            {/* 1. AŞAMA TOOLTIP + 2. AŞAMA DETAY PENCERESİ */}
                            {isPointHovered && (
                              <div className={`absolute bottom-full pb-2 ${tooltipPosClass} z-50`}>
                                <div className="relative bg-[#070b14] border border-slate-700 rounded-xl p-2.5 text-[10px] font-mono shadow-2xl w-52">
                                  <div className="text-white font-bold pb-1.5 mb-1.5 border-b border-slate-800 text-[10.5px] flex items-center justify-between gap-1">
                                    <span>{pt.fullLabel}</span>
                                    <span className="text-[8.5px] font-sans font-normal text-slate-400">Detay için satıra gelin</span>
                                  </div>

                                  {/* CİRO SATIRI */}
                                  <div
                                    onMouseEnter={() => setHoveredChartMetric('revenue')}
                                    className={`flex items-center justify-between px-1.5 py-0.5 -mx-1 rounded cursor-pointer transition-colors ${
                                      hoveredChartMetric === 'revenue'
                                        ? 'bg-blue-500/20 text-blue-300 ring-1 ring-blue-500/40'
                                        : 'text-blue-400 hover:bg-slate-800/80'
                                    }`}
                                  >
                                    <span>Ciro: {formatMoney(pt.revenue, 'TRY').formatted}</span>
                                    {pt.revenueDetails.length > 0 && (
                                      <span className="text-[8.5px] text-blue-300/80 font-sans">({pt.revenueDetails.length}) ▸</span>
                                    )}
                                  </div>

                                  {/* MALİYET SATIRI */}
                                  <div
                                    onMouseEnter={() => setHoveredChartMetric('cost')}
                                    className={`flex items-center justify-between px-1.5 py-0.5 -mx-1 rounded cursor-pointer transition-colors ${
                                      hoveredChartMetric === 'cost'
                                        ? 'bg-orange-500/20 text-orange-300 ring-1 ring-orange-500/40'
                                        : 'text-orange-400 hover:bg-slate-800/80'
                                    }`}
                                  >
                                    <span>Maliyet: {formatMoney(pt.cost, 'TRY').formatted}</span>
                                    {pt.costDetails.length > 0 && (
                                      <span className="text-[8.5px] text-orange-300/80 font-sans">({pt.costDetails.length}) ▸</span>
                                    )}
                                  </div>

                                  {/* GİDER SATIRI */}
                                  <div
                                    onMouseEnter={() => setHoveredChartMetric('expense')}
                                    className={`flex items-center justify-between px-1.5 py-0.5 -mx-1 mb-1 rounded cursor-pointer transition-colors ${
                                      hoveredChartMetric === 'expense'
                                        ? 'bg-purple-500/20 text-purple-300 ring-1 ring-purple-500/40'
                                        : 'text-purple-400 hover:bg-slate-800/80'
                                    }`}
                                  >
                                    <span>Gider: {formatMoney(pt.expense, 'TRY').formatted}</span>
                                    {pt.expenseDetails.length > 0 && (
                                      <span className="text-[8.5px] text-purple-300/80 font-sans">({pt.expenseDetails.length}) ▸</span>
                                    )}
                                  </div>

                                  <div className="border-t border-slate-800 pt-1 mt-0.5 space-y-0.5">
                                    {/* MAĞAZA KÂRI SATIRI */}
                                    {pt.posRev > 0 && (
                                      <div
                                        onMouseEnter={() => setHoveredChartMetric('posProfit')}
                                        className={`flex items-center justify-between px-1.5 py-0.5 -mx-1 rounded text-[9.5px] cursor-pointer transition-colors ${
                                          hoveredChartMetric === 'posProfit'
                                            ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40'
                                            : 'text-cyan-400 hover:bg-slate-800/80'
                                        }`}
                                      >
                                        <span>Mağaza Kârı: {formatMoney(pt.posProfit, 'TRY').formatted}</span>
                                        {pt.posProfitDetails.length > 0 && (
                                          <span className="text-[8px] text-cyan-300/80 font-sans">({pt.posProfitDetails.length}) ▸</span>
                                        )}
                                      </div>
                                    )}

                                    {/* ABONELİK KÂRI SATIRI */}
                                    {pt.subRev > 0 && (
                                      <div
                                        onMouseEnter={() => setHoveredChartMetric('subProfit')}
                                        className={`flex items-center justify-between px-1.5 py-0.5 -mx-1 rounded text-[9.5px] cursor-pointer transition-colors ${
                                          hoveredChartMetric === 'subProfit'
                                            ? 'bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/40'
                                            : 'text-indigo-400 hover:bg-slate-800/80'
                                        }`}
                                      >
                                        <span>Abonelik Kârı: +{formatMoney(pt.subProfit, 'TRY').formatted}</span>
                                        {pt.subProfitDetails.length > 0 && (
                                          <span className="text-[8px] text-indigo-300/80 font-sans">({pt.subProfitDetails.length}) ▸</span>
                                        )}
                                      </div>
                                    )}

                                    {/* DİĞER İŞLER KÂRI SATIRI */}
                                    {pt.jobProfitDetails.length > 0 && (
                                      <div
                                        onMouseEnter={() => setHoveredChartMetric('jobProfit')}
                                        className={`flex items-center justify-between px-1.5 py-0.5 -mx-1 rounded text-[9.5px] cursor-pointer transition-colors ${
                                          hoveredChartMetric === 'jobProfit'
                                            ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                                            : 'text-amber-400 hover:bg-slate-800/80'
                                        }`}
                                      >
                                        <span>Diğer İşler Kârı: {pt.jobProfit > 0 ? '+' : ''}{formatMoney(pt.jobProfit, 'TRY').formatted}</span>
                                        <span className="text-[8px] text-amber-300/80 font-sans">({pt.jobProfitDetails.length}) ▸</span>
                                      </div>
                                    )}

                                    {/* FAİZ / FİNANSMAN SATIRI */}
                                    {pt.interestRev > 0 && (
                                      <div
                                        onMouseEnter={() => setHoveredChartMetric('interest')}
                                        className={`flex items-center justify-between px-1.5 py-0.5 -mx-1 rounded text-[9.5px] cursor-pointer transition-colors ${
                                          hoveredChartMetric === 'interest'
                                            ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                                            : 'text-emerald-400 hover:bg-slate-800/80'
                                        }`}
                                      >
                                        <span>Faiz/Finansman: +{formatMoney(pt.interestRev, 'TRY').formatted}</span>
                                        {pt.interestDetails.length > 0 && (
                                          <span className="text-[8px] text-emerald-300/80 font-sans">({pt.interestDetails.length}) ▸</span>
                                        )}
                                      </div>
                                    )}

                                    {/* NET KÂR VE MARJ */}
                                    <div
                                      onMouseEnter={() => setHoveredChartMetric(null)}
                                      className={`pt-0.5 ${pt.profit >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}`}
                                    >
                                      Net: {formatMoney(pt.profit, 'TRY').formatted}
                                    </div>
                                    {pt.revenue > 0 && (
                                      <div className="text-slate-400 text-[9px]">Marj: %{pt.marginPct.toFixed(1)}</div>
                                    )}
                                  </div>

                                  {/* 2. AŞAMA: RAKAMI OLUŞTURAN KALEMLERİN DETAY PENCERESİ */}
                                  {activeMetricConfig && (
                                    <div
                                      className={`absolute top-0 ${
                                        openDetailOnLeft ? 'right-full pr-1.5' : 'left-full pl-1.5'
                                      } z-50 w-72 sm:w-80`}
                                    >
                                      <div className={`bg-[#090e1a] border ${activeMetricConfig.borderColor} rounded-xl p-2.5 shadow-2xl font-sans`}>
                                        <div className="flex items-center justify-between gap-2 pb-1.5 mb-2 border-b border-slate-800">
                                          <span className={`text-[10.5px] font-black uppercase tracking-wide ${activeMetricConfig.colorText}`}>
                                            {activeMetricConfig.title}
                                          </span>
                                          <span className={`text-[10px] font-mono font-bold ${activeMetricConfig.colorText}`}>
                                            {formatMoney(activeMetricConfig.total, 'TRY').formatted}
                                          </span>
                                        </div>

                                        {activeMetricConfig.items.length === 0 ? (
                                          <div className="py-3 text-center text-[10px] text-slate-500">
                                            Bu kaleme ait işlem kaydı bulunmuyor.
                                          </div>
                                        ) : (
                                          <div className="max-h-56 overflow-y-auto custom-scrollbar space-y-1.5 pr-0.5">
                                            {activeMetricConfig.items.map(item => (
                                              <div
                                                key={item.id}
                                                className="bg-[#0f172a] border border-slate-800/90 rounded-lg p-2 text-[10px]"
                                              >
                                                <div className="flex items-center justify-between gap-1.5 mb-1">
                                                  <div className="flex items-center gap-1 min-w-0 flex-wrap">
                                                    <span className="text-[8.5px] font-bold px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 border border-slate-700 truncate max-w-[115px]">
                                                      {item.companyName}
                                                    </span>
                                                    <span className={`text-[8.5px] font-bold px-1.5 py-0.2 rounded border truncate max-w-[125px] ${activeMetricConfig.badgeBg}`}>
                                                      {item.category}
                                                    </span>
                                                  </div>
                                                  <span className={`font-mono font-bold shrink-0 ${activeMetricConfig.colorText}`}>
                                                    {formatMoney(item.amount, 'TRY').formatted}
                                                  </span>
                                                </div>
                                                <div className="text-slate-200 font-medium leading-snug break-words">
                                                  {item.title}
                                                </div>
                                                {item.subtitle && (
                                                  <div className="text-[9px] text-slate-400 mt-0.5 font-mono">
                                                    {item.subtitle}
                                                  </div>
                                                )}
                                              </div>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              </div>
                            )}
                            <div className={`w-full flex justify-center ${pnlPeriod === 'daily' ? 'gap-0.5' : 'gap-1 sm:gap-1.5'} items-end h-full relative`}>
                              <div
                                className={`w-1/2 max-w-[22px] rounded-t transition-all duration-700 ease-out shadow-sm ${
                                  pt.isCurrent
                                    ? 'bg-blue-400 ring-1 ring-blue-300'
                                    : pt.isFuture
                                    ? 'bg-blue-500/20'
                                    : 'bg-blue-500'
                                }`}
                                style={{ height: `${revHeight}%` }}
                              />
                              <div
                                className={`w-1/2 max-w-[22px] rounded-t transition-all duration-700 ease-out delay-75 shadow-sm ${
                                  pt.isCurrent
                                    ? 'bg-orange-400 ring-1 ring-orange-300'
                                    : pt.isFuture
                                    ? 'bg-orange-500/20'
                                    : 'bg-orange-500'
                                }`}
                                style={{ height: `${outHeight}%` }}
                              />
                            </div>
                            <div className={`${pnlPeriod === 'daily' ? 'text-[7px] sm:text-[8px] md:text-[9px]' : pnlPeriod === 'weekly' ? 'text-[7px] sm:text-[8px]' : 'text-[8px] sm:text-[9px]'} font-bold mt-1 text-center truncate w-full shrink-0 transition-colors ${
                              pt.isCurrent ? 'text-indigo-400 font-black' : pt.isFuture ? 'text-slate-600' : 'text-slate-500 group-hover:text-slate-300'
                            }`}>
                              {pt.label}
                            </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* --- ALT: P&L FİNANSAL ÖZET TABLOSU --- */}
                <div className="pt-2.5 border-t border-slate-800/80 shrink-0">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                      <FileText size={12} className="text-indigo-400" />
                      {pnlPeriod === 'daily'
                        ? `Günlük Finansal Özet Tablosu (Bu Ay - ${pnlData.points.length} Gün)`
                        : pnlPeriod === 'weekly'
                        ? 'Haftalık Finansal Özet Tablosu (Son 16 Hafta)'
                        : '12 Aylık Finansal Özet Tablosu (Son 1 Yıl)'}
                    </span>
                    <span className="text-[9px] text-slate-500 font-mono">Ciro • Net Kâr • Kâr Marjı</span>
                  </div>
                  <div className="overflow-x-auto custom-scrollbar flex gap-1.5 pb-1">
                    {pnlData.points.map((pt) => {
                      const isCurrent = pt.isCurrent
                      return (
                        <div
                          key={pt.key}
                          className={`flex-1 min-w-[70px] p-1.5 rounded-lg border text-center font-mono transition-colors shrink-0 ${
                            isCurrent
                              ? 'bg-indigo-950/40 border-indigo-500/60 ring-1 ring-indigo-500/30'
                              : pt.isFuture
                              ? 'bg-[#070b14]/40 border-slate-800/40 opacity-60'
                              : 'bg-[#070b14]/70 border-slate-800/70 hover:border-slate-700'
                          }`}
                        >
                          <span className={`text-[8px] font-sans font-bold block truncate ${
                            isCurrent ? 'text-indigo-300 font-black' : pt.isFuture ? 'text-slate-500' : 'text-slate-400'
                          }`}>
                            {pt.summaryLabel}
                          </span>
                          <span className={`text-[9px] font-bold block mt-0.5 truncate ${pt.isFuture ? 'text-blue-400/50' : 'text-blue-400'}`} title={`Ciro: ${formatMoney(pt.revenue, 'TRY').formatted}`}>
                            {formatMoney(pt.revenue, 'TRY').formatted}
                          </span>
                          <span
                            className={`text-[9px] font-bold block mt-0.5 truncate ${
                              pt.isFuture
                                ? 'text-slate-500'
                                : pt.profit >= 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                            }`}
                            title={`Net Kâr: ${formatMoney(pt.profit, 'TRY').formatted}`}
                          >
                            {pt.profit >= 0 ? '+' : ''}{formatMoney(pt.profit, 'TRY').formatted}
                          </span>
                          <span className={`text-[8px] block mt-0.5 font-sans ${
                            pt.isFuture
                              ? 'text-slate-600'
                              : pt.marginPct >= 0
                              ? 'text-emerald-400/90'
                              : 'text-rose-400/90'
                          }`}>
                            %{pt.marginPct.toFixed(0)} Marj
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </>
            ) : (
              <>
                {/* --- ORTA: STOK DEĞER ÇUBUK VE TREND GRAFİĞİ --- */}
                <div className="pt-3 border-t border-slate-800/60 flex-1 flex items-end min-h-[160px] pb-2">
                  <div className={`flex items-end h-full w-full ${pnlPeriod === 'daily' ? 'gap-0.5 sm:gap-1' : 'gap-1 sm:gap-1.5 md:gap-2'}`}>
                    {stockValuationData.points.map((pt) => {
                      const valHeight = Math.max((pt.stockValuation / stockValuationData.maxVal) * 100, 3)
                      const flowVal = Math.max(pt.inVal, pt.outVal)
                      const flowHeight = flowVal > 0 ? Math.max((flowVal / stockValuationData.maxVal) * 100, 3) : 1

                      return (
                        <div key={pt.key} className="flex-1 flex flex-col justify-end items-center gap-1 group relative h-full min-w-0">
                          {/* Tooltip Hover Popover */}
                          <div className="absolute bottom-full mb-2 opacity-0 group-hover:opacity-100 transition-opacity bg-[#070b14] border border-slate-700 rounded-lg p-2.5 text-[10px] font-mono shadow-2xl z-20 w-48 pointer-events-none">
                            <div className="text-white font-bold pb-1 mb-1.5 border-b border-slate-800 text-[10px] flex items-center justify-between">
                              <span className="truncate">{pt.fullLabel}</span>
                              {pt.isCurrent && <span className="text-[8px] bg-emerald-500/20 text-emerald-400 px-1 py-0.5 rounded font-sans shrink-0">Bugün</span>}
                            </div>
                            <div className="text-emerald-400 font-bold mb-1 flex justify-between">
                              <span className="text-slate-400 font-sans">Envanter:</span>
                              <span>{formatMoney(pt.stockValuation, 'TRY').formatted}</span>
                            </div>
                            <div className="text-cyan-400 flex justify-between">
                              <span className="text-slate-400 font-sans">Giriş (+):</span>
                              <span>+{formatMoney(pt.inVal, 'TRY').formatted}</span>
                            </div>
                            <div className="text-orange-400 flex justify-between">
                              <span className="text-slate-400 font-sans">Çıkış (-):</span>
                              <span>-{formatMoney(pt.outVal, 'TRY').formatted}</span>
                            </div>
                            <div className={`pt-1 mt-1 border-t border-slate-800 flex justify-between font-bold ${
                              pt.netChange > 0 ? 'text-emerald-400' : pt.netChange < 0 ? 'text-rose-400' : 'text-slate-400'
                            }`}>
                              <span className="font-sans">Net Akış:</span>
                              <span>{pt.netChange > 0 ? '+' : ''}{formatMoney(pt.netChange, 'TRY').formatted}</span>
                            </div>
                            {pt.changeFromPrev !== 0 && (
                              <div className={`text-[9px] mt-0.5 flex justify-between font-sans ${
                                pt.changeFromPrev > 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}>
                                <span>Öncekine Göre:</span>
                                <span>{pt.changeFromPrev > 0 ? '▲ Artış' : '▼ Azalış'}</span>
                              </div>
                            )}
                          </div>

                          {/* Barlar: Sol Envanter Değeri, Sağ Net Giriş/Çıkış */}
                          <div className={`w-full flex justify-center ${pnlPeriod === 'daily' ? 'gap-0.5' : 'gap-1 sm:gap-1.5'} items-end h-full relative`}>
                            {/* Sol Bar: Envanter Değeri */}
                            <div
                              className={`w-1/2 max-w-[22px] rounded-t transition-all duration-700 ease-out shadow-sm ${
                                pt.isCurrent
                                  ? 'bg-emerald-400 ring-1 ring-emerald-300'
                                  : pt.isFuture
                                  ? 'bg-emerald-500/20'
                                  : pt.netChange > 0
                                  ? 'bg-gradient-to-t from-emerald-600 to-teal-400'
                                  : pt.netChange < 0
                                  ? 'bg-gradient-to-t from-amber-600 to-rose-400'
                                  : 'bg-teal-500'
                              }`}
                              style={{ height: `${valHeight}%` }}
                            />
                            {/* Sağ Bar: Dönem Giriş/Çıkış Akışı */}
                            <div
                              className={`w-1/2 max-w-[22px] rounded-t transition-all duration-700 ease-out delay-75 shadow-sm ${
                                pt.isFuture
                                  ? 'bg-slate-700/20'
                                  : pt.inVal >= pt.outVal && pt.inVal > 0
                                  ? 'bg-cyan-500'
                                  : pt.outVal > 0
                                  ? 'bg-orange-500'
                                  : 'bg-slate-700/40'
                              }`}
                              style={{ height: `${flowHeight}%` }}
                            />
                          </div>

                          <div className={`${pnlPeriod === 'daily' ? 'text-[7px] sm:text-[8px] md:text-[9px]' : pnlPeriod === 'weekly' ? 'text-[7px] sm:text-[8px]' : 'text-[8px] sm:text-[9px]'} font-bold mt-1 text-center truncate w-full shrink-0 transition-colors ${
                            pt.isCurrent ? 'text-emerald-400 font-black' : pt.isFuture ? 'text-slate-600' : 'text-slate-500 group-hover:text-slate-300'
                          }`}>
                            {pt.label}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* --- ALT: DÖNEMSEL STOK ÖZET TABLOSU --- */}
                <div className="pt-2.5 border-t border-slate-800/80 shrink-0">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Package size={12} className="text-emerald-400" />
                      {pnlPeriod === 'daily'
                        ? `Günlük Envanter Değer Tablosu (Bu Ay - ${stockValuationData.points.length} Gün)`
                        : pnlPeriod === 'weekly'
                        ? 'Haftalık Envanter Değer Tablosu (Son 16 Hafta)'
                        : '12 Aylık Envanter Değer Tablosu (Son 1 Yıl)'}
                    </span>
                    <span className="text-[9px] text-slate-500 font-mono">Envanter Değeri • Net Değişim • Giriş / Çıkış</span>
                  </div>
                  <div className="overflow-x-auto custom-scrollbar flex gap-1.5 pb-1">
                    {stockValuationData.points.map((pt) => {
                      const isCurrent = pt.isCurrent
                      return (
                        <div
                          key={pt.key}
                          className={`flex-1 min-w-[70px] p-1.5 rounded-lg border text-center font-mono transition-colors shrink-0 ${
                            isCurrent
                              ? 'bg-emerald-950/40 border-emerald-500/60 ring-1 ring-emerald-500/30'
                              : pt.isFuture
                              ? 'bg-[#070b14]/40 border-slate-800/40 opacity-60'
                              : 'bg-[#070b14]/70 border-slate-800/70 hover:border-slate-700'
                          }`}
                        >
                          <span className={`text-[8px] font-sans font-bold block truncate ${
                            isCurrent ? 'text-emerald-300 font-black' : pt.isFuture ? 'text-slate-500' : 'text-slate-400'
                          }`}>
                            {pt.summaryLabel}
                          </span>
                          <span className={`text-[9px] font-bold block mt-0.5 truncate ${pt.isFuture ? 'text-emerald-400/50' : 'text-emerald-400'}`} title={`Stok Değeri: ${formatMoney(pt.stockValuation, 'TRY').formatted}`}>
                            {formatMoney(pt.stockValuation, 'TRY').formatted}
                          </span>
                          <span
                            className={`text-[9px] font-bold block mt-0.5 truncate ${
                              pt.isFuture
                                ? 'text-slate-500'
                                : pt.netChange >= 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                            }`}
                            title={`Net Değişim: ${formatMoney(pt.netChange, 'TRY').formatted}`}
                          >
                            {pt.netChange >= 0 ? '+' : ''}{formatMoney(pt.netChange, 'TRY').formatted}
                          </span>
                          <span className="text-[8px] block mt-0.5 font-sans text-slate-500 truncate" title={`Giriş: ${formatMoney(pt.inVal, 'TRY').formatted} / Çıkış: ${formatMoney(pt.outVal, 'TRY').formatted}`}>
                            G:{Math.round(pt.inVal / 1000)}k • Ç:{Math.round(pt.outVal / 1000)}k
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* SAĞ KOLON: 1. YAKLAŞAN VE AY SONU VADELERİ + 2. CARİ BORÇ & ALACAK KIYASLAMA */}
          <div className="flex flex-col gap-4 lg:col-span-1">
             
             {/* 1. YAKLAŞAN VE AY SONU VADELERİ (SABİT GİDERLER & KREDİ TAKSİTLERİ) */}
             <div style={{ animation: 'fadeInUp 0.5s both 0.25s' }} className="bg-[#0d1322] border border-slate-800/80 rounded-xl shadow-xl overflow-hidden flex flex-col h-[270px]">
                {/* Kart Başlığı & Ay Bilgisi */}
                <div className="p-2.5 bg-[#0a0f1d] border-b border-slate-800/80 flex items-center justify-between shrink-0">
                   <div className="flex items-center gap-1.5 min-w-0">
                     <Clock size={14} className="text-amber-400 shrink-0" />
                     <h3 className="text-white font-bold text-xs uppercase tracking-wider truncate">
                       Yaklaşan ve Ay Sonu Vadeleri
                     </h3>
                   </div>
                   <div className="flex items-center gap-1.5 shrink-0">
                     <span className="text-[9px] text-slate-400 font-mono capitalize">{currentMonthName}</span>
                     <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${
                       duesPaidCount === duesTotalCount && duesTotalCount > 0
                         ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                         : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                     }`}>
                       {duesPaidCount}/{duesTotalCount} Ödendi
                     </span>
                   </div>
                </div>

                {/* Mini Bütçe, Filtreler & Kalan Şeridi */}
                <div className="px-2.5 py-1.5 bg-[#070b14]/70 border-b border-slate-800/60 flex items-center justify-between gap-1 text-[9px] shrink-0 font-mono">
                  <div className="flex items-center gap-2">
                    <div>
                      <span className="text-slate-500 block font-sans text-[7.5px] uppercase tracking-wider">Kalan Borç</span>
                      <span className="text-xs font-black text-amber-400">{formatMoney(duesPendingTotalTRY, 'TRY').formatted}</span>
                    </div>

                    {/* Filtre Butonları: Tümü / Krediler / Sabit */}
                    <div className="flex items-center bg-[#0d1322] border border-slate-800 rounded p-0.5 text-[8.5px] font-sans font-bold ml-1">
                      <button
                        onClick={() => setDuesTypeFilter('all')}
                        className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                          duesTypeFilter === 'all' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Tümü ({duesTotalCount})
                      </button>
                      <button
                        onClick={() => setDuesTypeFilter('loan')}
                        className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer flex items-center gap-1 ${
                          duesTypeFilter === 'loan' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'
                        }`}
                        title="Banka Kredisi Taksitleri"
                      >
                        <BadgePercent size={10} />
                        <span>Kredi ({loanDuesCount})</span>
                      </button>
                      <button
                        onClick={() => setDuesTypeFilter('recurring')}
                        className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                          duesTypeFilter === 'recurring' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'
                        }`}
                        title="Sabit Giderler"
                      >
                        Sabit ({recurringDuesCount})
                      </button>
                      <button
                        onClick={() => setDuesTypeFilter('settlement')}
                        className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer flex items-center gap-1 ${
                          duesTypeFilter === 'settlement' ? 'bg-amber-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'
                        }`}
                        title="Ortak Kredi Kartı Mahsup ve Merkeze Virmanlar"
                      >
                        <CreditCard size={10} />
                        <span>Kart Mahsubu ({settlementDuesCount})</span>
                      </button>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <Link
                      href={duesTypeFilter === 'loan' ? '/bank-loans' : '/expenses'}
                      className="text-indigo-400 hover:text-indigo-300 font-sans font-bold flex items-center gap-0.5 hover:underline text-[8.5px]"
                    >
                      {duesTypeFilter === 'loan' ? 'Krediler' : 'Giderler'} <ArrowUpRight size={10} />
                    </Link>
                  </div>
                </div>

                {/* Geçmiş Aylardan Ödenmemiş Uyarısı (Varsa) */}
                {pastUnpaidDuesList.length > 0 && (
                  <div className="px-2.5 py-1 bg-rose-950/30 border-b border-rose-500/30 flex items-center justify-between text-[9px] shrink-0">
                    <span className="text-rose-400 font-bold flex items-center gap-1 truncate">
                      <AlertTriangle size={11} className="shrink-0 animate-pulse" />
                      Geçmişten {pastUnpaidDuesList.length} vadesi geçmiş taksit/borç!
                    </span>
                    <span className="text-rose-300 font-mono font-bold shrink-0">
                      +{formatMoney(pastUnpaidTotalTRY, 'TRY').formatted}
                    </span>
                  </div>
                )}

                {/* Vadeler Listesi */}
                <div className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-1.5">
                  {/* Geçmiş dönemden sarkanlar varsa en tepede kırmızı uyarıyla listelenir */}
                  {pastUnpaidDuesList
                    .filter(p => duesTypeFilter === 'all' || p.type === duesTypeFilter)
                    .map((p) => {
                      const comp = companies.find(c => c.id === p.companyId)
                      return (
                        <div
                          key={p.id}
                          className="flex justify-between items-center p-1.5 rounded-lg bg-rose-950/20 border border-rose-500/40 hover:border-rose-500 transition-colors"
                        >
                          <div className="flex items-start gap-1.5 min-w-0 pr-2">
                            <div className="p-1 rounded bg-rose-500/10 text-rose-400 shrink-0">
                              {p.type === 'loan' ? <BadgePercent size={11} /> : <AlertTriangle size={11} />}
                            </div>
                            <div className="flex flex-col min-w-0">
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] font-bold text-slate-200 truncate">{p.title}</span>
                                <span className={`text-[8px] px-1 rounded font-bold shrink-0 ${
                                  p.type === 'loan' ? 'bg-indigo-500/30 text-indigo-200' : 'bg-rose-500/20 text-rose-300'
                                }`}>
                                  {p.type === 'loan' ? 'Kredi' : p.monthLabel}
                                </span>
                              </div>
                              <div className="text-[8px] text-rose-400 font-mono truncate">
                                {p.daysOverdue} gün gecikti • {p.subtitle} • {comp?.name || 'Merkez'}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-[10px] font-mono font-bold text-rose-400">
                              {formatMoney(p.amount, p.currency).formatted}
                            </div>
                            {p.type === 'settlement' ? (
                              <button
                                onClick={() => openSettlementModal(p)}
                                className="text-[8px] text-amber-400 hover:text-amber-300 font-bold block hover:underline cursor-pointer"
                              >
                                {p.linkText}
                              </button>
                            ) : (
                              <Link
                                href={p.linkUrl}
                                className="text-[8px] text-indigo-400 hover:text-indigo-300 font-bold block hover:underline"
                              >
                                {p.linkText}
                              </Link>
                            )}
                          </div>
                        </div>
                      )
                    })}

                  {/* Bu ayın vadeleri */}
                  {filteredCurrentMonthDues.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center p-4 border border-dashed border-slate-700/60 rounded-xl bg-slate-800/10 text-slate-500 shadow-inner m-1">
                      <Clock size={20} className="mb-2 opacity-70 text-amber-400 animate-bounce" />
                      <span className="text-[10px] font-bold text-slate-400">
                        {duesTypeFilter === 'loan' ? 'Bu Ay Ödenecek Kredi Taksiti Yok' : duesTypeFilter === 'recurring' ? 'Tanımlı Sabit Gider Yok' : 'Bu Ay Vadesi Gelen Ödeme Yok'}
                      </span>
                      <Link
                        href={duesTypeFilter === 'loan' ? '/bank-loans' : '/expenses'}
                        className="text-[9px] text-indigo-400 hover:underline mt-1 font-bold"
                      >
                        {duesTypeFilter === 'loan' ? 'Kredileri Görüntüle →' : 'Gider ve Şablonları Yönet →'}
                      </Link>
                    </div>
                  ) : (
                    filteredCurrentMonthDues.map((item, idx) => {
                      const comp = companies.find(c => c.id === item.companyId)
                      let badgeColor = 'bg-slate-800 text-slate-300 border-slate-700'
                      let badgeText = `${item.diffDays} gün kaldı`

                      if (item.isPaid) {
                        badgeColor = 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                        badgeText = `Ödendi ${item.paidDate ? `(${formatDateTR(item.paidDate)})` : ''}`
                      } else if (item.diffDays < 0) {
                        badgeColor = 'bg-rose-500/15 text-rose-400 border-rose-500/30 font-bold'
                        badgeText = `${Math.abs(item.diffDays)} gün gecikti!`
                      } else if (item.diffDays === 0) {
                        badgeColor = 'bg-amber-500/20 text-amber-300 border-amber-500/40 animate-pulse font-bold'
                        badgeText = 'Bugün son gün!'
                      } else if (item.type === 'recurring' && item.effectiveDueDay === 0) {
                        badgeColor = 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                        badgeText = `Ay Sonu (${item.effectiveDueDay}. gün)`
                      } else {
                        badgeText = `Ayın ${item.effectiveDueDay}'i (${item.diffDays} gün)`
                      }

                      return (
                        <div
                          key={item.id}
                          style={{ animation: 'fadeSlideRight 0.3s both', animationDelay: `${0.1 + (idx * 0.03)}s` }}
                          className={`flex justify-between items-center p-1.5 rounded-lg border transition-colors ${
                            item.isPaid
                              ? 'bg-[#070b14]/50 border-slate-800/40 opacity-70'
                              : item.diffDays < 0
                              ? 'bg-rose-950/10 border-rose-500/30 hover:border-rose-500/50'
                              : 'bg-[#070b14] border-slate-800/60 hover:border-slate-700'
                          }`}
                        >
                          <div className="flex items-start gap-1.5 min-w-0 pr-2">
                            <div className={`p-1 rounded shrink-0 ${
                              item.isPaid
                                ? 'bg-emerald-500/10 text-emerald-400'
                                : item.diffDays < 0
                                ? 'bg-rose-500/10 text-rose-400'
                                : item.type === 'loan'
                                ? 'bg-indigo-500/20 text-indigo-400'
                                : item.type === 'settlement'
                                ? 'bg-amber-500/20 text-amber-400'
                                : 'bg-slate-800/50 text-slate-400'
                            }`}>
                              {item.isPaid ? <CheckCircle2 size={11} /> : item.type === 'loan' ? <BadgePercent size={11} /> : item.type === 'settlement' ? <CreditCard size={11} /> : <Calendar size={11} />}
                            </div>
                            <div className="flex flex-col min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className={`text-[10px] font-bold truncate ${item.isPaid ? 'line-through text-slate-400' : 'text-slate-200'}`}>
                                  {item.title}
                                </span>
                                {item.type === 'loan' && (
                                  <span className="text-[7.5px] px-1 py-0.2 rounded font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 shrink-0">
                                    Kredi
                                  </span>
                                )}
                                {item.type === 'settlement' && (
                                  <span className="text-[7.5px] px-1 py-0.2 rounded font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 shrink-0">
                                    Kart Mahsubu
                                  </span>
                                )}
                                <span className={`text-[8px] px-1 py-0.2 rounded border font-mono shrink-0 ${badgeColor}`}>
                                  {badgeText}
                                </span>
                              </div>
                              <div className="text-[8px] text-slate-500 font-sans truncate">
                                {comp?.name || 'Merkez'} • {item.subtitle}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className={`text-[10px] font-mono font-bold ${item.isPaid ? 'text-slate-500' : 'text-slate-200'}`}>
                              {formatMoney(item.amount, item.currency).formatted}
                            </div>
                            {item.type === 'settlement' && !item.isPaid ? (
                              <button
                                onClick={() => openSettlementModal(item)}
                                className="text-[8px] text-amber-400 hover:text-amber-300 font-bold block hover:underline cursor-pointer"
                              >
                                {item.linkText}
                              </button>
                            ) : item.linkUrl === '#' ? (
                              <span className="text-[8px] text-emerald-400 font-bold block">
                                {item.linkText}
                              </span>
                            ) : (
                              <Link
                                href={item.linkUrl}
                                className="text-[8px] text-indigo-400 hover:text-indigo-300 font-bold block hover:underline"
                              >
                                {item.linkText}
                              </Link>
                            )}
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
             </div>

             {/* 2. CARİ BORÇ & ALACAK DAĞILIMI VE GEÇMİŞ DÖNEM KIYASLAMASI (ÖNERİ 2) */}
             <div style={{ animation: 'fadeInUp 0.5s both 0.3s' }} className="bg-[#0d1322] border border-slate-800/80 rounded-xl shadow-xl overflow-hidden flex flex-col h-[330px]">
                {/* Kart Üst Başlık & Sekmeler */}
                <div className="p-2.5 bg-[#0a0f1d] border-b border-slate-800/80 flex flex-col gap-2 shrink-0">
                  <div className="flex items-center justify-between">
                    <h3 className="text-white font-bold text-xs uppercase tracking-wider flex items-center gap-1.5">
                      <Scale size={14} className="text-indigo-400" />
                      Cari Borç & Alacak Kıyas
                    </h3>

                    {/* Kıyaslama Periyodu Seçici */}
                    <div className="flex items-center bg-[#070b14] border border-slate-800 rounded p-0.5 text-[9px] font-bold">
                      <button
                        onClick={() => setCariPeriod('month')}
                        className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer ${cariPeriod === 'month' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'}`}
                      >
                        Geçen Ay
                      </button>
                      <button
                        onClick={() => setCariPeriod('30days')}
                        className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer ${cariPeriod === '30days' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'}`}
                      >
                        30 Gün
                      </button>
                    </div>
                  </div>

                  {/* Sekmeler: Borçlar vs. Alacaklar */}
                  <div className="grid grid-cols-2 gap-1.5 text-[10px] font-bold">
                    <button
                      onClick={() => setCariTab('payables')}
                      className={`py-1 px-2 rounded-lg border flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        cariTab === 'payables'
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-400 shadow-xs'
                          : 'bg-[#070b14] border-slate-800/80 text-slate-400 hover:text-white hover:border-slate-700'
                      }`}
                    >
                      <Building2 size={11} />
                      <span>Borçlar ({supplierComparisonList.length})</span>
                    </button>

                    <button
                      onClick={() => setCariTab('receivables')}
                      className={`py-1 px-2 rounded-lg border flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        cariTab === 'receivables'
                          ? 'bg-blue-500/15 border-blue-500/40 text-blue-400 shadow-xs'
                          : 'bg-[#070b14] border-slate-800/80 text-slate-400 hover:text-white hover:border-slate-700'
                      }`}
                    >
                      <Users size={11} />
                      <span>Alacaklar ({customerComparisonList.length})</span>
                    </button>
                  </div>
                </div>

                {/* Mini KPI Özet Şeridi */}
                <div className="px-3 py-1.5 bg-[#070b14]/70 border-b border-slate-800/60 flex items-center justify-between text-[9px] shrink-0 font-mono">
                  <div>
                    <span className="text-slate-400 block font-sans text-[8px] uppercase tracking-wider">
                      {cariTab === 'payables' ? 'Toplam Açık Borç' : 'Toplam Açık Alacak'}
                    </span>
                    <span className={`text-xs font-black ${cariTab === 'payables' ? 'text-amber-400' : 'text-blue-400'}`}>
                      {formatMoney(cariTab === 'payables' ? comparisonSummary.supp.current : comparisonSummary.cust.current, 'TRY').formatted}
                    </span>
                  </div>

                  <div className="text-right">
                    <span className="text-slate-400 block font-sans text-[8px] uppercase tracking-wider">
                      {cariPeriod === 'month' ? 'Geçen Aya Göre' : 'Son 30 Güne Göre'}
                    </span>
                    {cariTab === 'payables' ? (
                      <span className={`font-bold flex items-center justify-end gap-0.5 ${
                        comparisonSummary.supp.diff <= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}>
                        {comparisonSummary.supp.diff >= 0 ? '+' : ''}{formatMoney(comparisonSummary.supp.diff, 'TRY').formatted}
                        <span className="text-[8px] opacity-80">({comparisonSummary.supp.diff <= 0 ? '▼ Ödendi' : '▲ Artış'})</span>
                      </span>
                    ) : (
                      <span className={`font-bold flex items-center justify-end gap-0.5 ${
                        comparisonSummary.cust.diff >= 0 ? 'text-blue-400' : 'text-emerald-400'
                      }`}>
                        {comparisonSummary.cust.diff >= 0 ? '+' : ''}{formatMoney(comparisonSummary.cust.diff, 'TRY').formatted}
                        <span className="text-[8px] opacity-80">({comparisonSummary.cust.diff >= 0 ? '▲' : '▼'} %{Math.abs(comparisonSummary.cust.pct).toFixed(1)})</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Arama Input'u */}
                <div className="px-2 pt-1.5 pb-1 bg-[#0d1322] shrink-0">
                  <div className="relative">
                    <Search size={11} className="absolute left-2 top-2 text-slate-500" />
                    <input
                      type="text"
                      placeholder="Cari ara..."
                      value={cariSearch}
                      onChange={(e) => setCariSearch(e.target.value)}
                      className="w-full bg-[#070b14] border border-slate-800/80 text-white text-[10px] pl-6 pr-6 py-1 rounded focus:outline-none focus:border-indigo-500/50"
                    />
                    {cariSearch && (
                      <button onClick={() => setCariSearch('')} className="absolute right-1.5 top-1.5 text-slate-500 hover:text-white cursor-pointer">
                        <X size={11} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Cariler Listesi (Scrollable) */}
                <div className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-1.5">
                  {filteredCariList.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center p-4 border border-dashed border-slate-800 rounded-lg bg-slate-900/20 text-slate-500 text-center">
                      <span className="text-[10px] font-bold text-slate-400">Kayıt Bulunamadı</span>
                      <span className="text-[8px] text-slate-500 mt-0.5">Bu kriterlere uygun açık bakiye yok.</span>
                    </div>
                  ) : (
                    filteredCariList.map((item, idx) => {
                      const maxBal = Math.max(...filteredCariList.map(i => Math.abs(i.currentBalTry)), 1)
                      const barPct = Math.min(100, Math.max(8, (Math.abs(item.currentBalTry) / maxBal) * 100))

                      return (
                        <div
                          key={item.id}
                          style={{ animation: 'fadeSlideRight 0.3s both', animationDelay: `${0.05 + idx * 0.03}s` }}
                          className="p-2 rounded-lg bg-[#070b14] border border-slate-800/60 hover:border-slate-700 transition-colors"
                        >
                          <div className="flex justify-between items-start gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="text-[10px] font-bold text-slate-200 truncate flex items-center gap-1.5" title={item.name}>
                                <span className="truncate">{item.name}</span>
                                {item.currency && item.currency !== 'TRY' && (
                                  <span className="text-[8px] font-mono px-1 py-0.2 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 shrink-0">
                                    {item.currency}
                                  </span>
                                )}
                              </div>
                              <div className="text-[8px] text-slate-400 font-mono mt-0.5">
                                Önceki: <span className="text-slate-300 font-bold">{formatMoney(item.previousBal, item.currency).formatted}</span>
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <div className={`text-[11px] font-mono font-bold ${
                                cariTab === 'payables' ? 'text-amber-400' : 'text-blue-400'
                              }`}>
                                {formatMoney(item.currentBal, item.currency).formatted}
                              </div>
                              {item.currency && item.currency !== 'TRY' && (
                                <div className="text-[8px] font-mono text-slate-500">
                                  ≈ {formatMoney(item.currentBalTry, 'TRY').formatted}
                                </div>
                              )}

                              <div className="text-[8px] font-mono mt-0.5 flex items-center justify-end gap-1">
                                {item.diff === 0 ? (
                                  <span className="text-slate-400 font-medium">Değişmedi</span>
                                ) : cariTab === 'payables' ? (
                                  item.diff < 0 ? (
                                    <span className="text-emerald-400 font-bold">
                                      {formatMoney(item.diff, item.currency).formatted} (▼ Ödendi)
                                    </span>
                                  ) : (
                                    <span className="text-rose-400 font-bold">
                                      +{formatMoney(item.diff, item.currency).formatted} (▲ Artış)
                                    </span>
                                  )
                                ) : (
                                  item.diff > 0 ? (
                                    <span className="text-blue-400 font-bold">
                                      +{formatMoney(item.diff, item.currency).formatted} (▲ %{Math.abs(item.pct).toFixed(0)})
                                    </span>
                                  ) : (
                                    <span className="text-emerald-400 font-bold">
                                      {formatMoney(item.diff, item.currency).formatted} (▼ Tahsilat)
                                    </span>
                                  )
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Hacim Barı */}
                          <div className="w-full h-1 bg-slate-800/80 rounded-full overflow-hidden mt-1.5">
                            <div
                              style={{ width: `${barPct}%` }}
                              className={`h-full rounded-full ${
                                cariTab === 'payables' ? 'bg-amber-500' : 'bg-blue-500'
                              }`}
                            />
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
             </div>
          </div>
      </div>

      {/* ANA ÖZET KUTUCUKLARI */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-start">
        
        {/* Banka */}
        <div style={{ animation: 'fadeInUp 0.5s both 0.3s' }} onClick={() => toggleSection('bank')} className={`bg-[#0d1322] border rounded-xl p-3.5 shadow-md cursor-pointer transition-all hover:border-indigo-500/60 hover:-translate-y-0.5 ${openSections.bank ? 'border-indigo-500 ring-1 ring-indigo-500' : 'border-slate-800/80'}`}>
          <div className="flex justify-between items-start">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">TOPLAM BANKA</span>
            <div className="flex items-center gap-1.5"><div className="p-1 bg-indigo-500/10 text-indigo-400 rounded-md"><Landmark size={14} /></div>{openSections.bank ? <ChevronUp size={13} className="text-slate-400" /> : <ChevronDown size={13} className="text-slate-400" />}</div>
          </div>
          <div className="my-2 font-mono flex items-baseline">
            <span className="text-xl font-black text-emerald-400">{loading ? '...' : formatMoney(totalBankTry, 'TRY').integerPart}</span>
            <span className="text-xs font-bold text-emerald-400/80">{loading ? '' : `,${formatMoney(totalBankTry, 'TRY').decimalPart}₺`}</span>
          </div>
          <div className="text-[10px] text-slate-500 font-medium flex justify-between items-center"><span>Aktif bankalar</span><span className="text-indigo-400 text-[10px]">({filteredBanks.length})</span></div>
          {openSections.bank && (
            <div className="mt-2.5 pt-2.5 border-t border-slate-800 space-y-1 text-xs animate-in fade-in slide-in-from-top-2 duration-200" onClick={(e) => e.stopPropagation()}>
              {filteredBanks.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-4 border border-dashed border-slate-700/60 rounded-lg bg-slate-800/10 text-slate-500 shadow-inner mt-2 mb-1">
                  <Landmark size={20} className="mb-2 opacity-70 text-indigo-400 animate-bounce" />
                  <p className="text-[9px] font-bold text-slate-400">Banka kaydı yok.</p>
                </div>
              ) : filteredBanks.map(b => (
                  <div key={b.id} className="py-1 flex justify-between items-center font-mono border-b border-slate-800/50 last:border-0"><span className="text-slate-300 font-sans font-medium truncate pr-2">{b.bank_name}</span><span className={`font-bold shrink-0 ${b.balance >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{formatMoney(b.balance, b.currency).formatted}</span></div>
              ))}
            </div>
          )}
        </div>

        {/* Kasa */}
        <div style={{ animation: 'fadeInUp 0.5s both 0.35s' }} onClick={() => toggleSection('cash')} className={`bg-[#0d1322] border rounded-xl p-3.5 shadow-md cursor-pointer transition-all hover:border-emerald-500/60 hover:-translate-y-0.5 ${openSections.cash ? 'border-emerald-500 ring-1 ring-emerald-500' : 'border-slate-800/80'}`}>
          <div className="flex justify-between items-start">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">NAKİT KASALAR</span>
            <div className="flex items-center gap-1.5"><div className="p-1 bg-emerald-500/10 text-emerald-400 rounded-md"><Wallet size={14} /></div>{openSections.cash ? <ChevronUp size={13} className="text-slate-400" /> : <ChevronDown size={13} className="text-slate-400" />}</div>
          </div>
          <div className="my-2 font-mono flex items-baseline">
            <span className="text-xl font-black text-emerald-400">{loading ? '...' : formatMoney(totalCashTry, 'TRY').integerPart}</span>
            <span className="text-xs font-bold text-emerald-400/80">{loading ? '' : `,${formatMoney(totalCashTry, 'TRY').decimalPart}₺`}</span>
          </div>
          <div className="text-[10px] text-slate-500 font-medium flex justify-between items-center"><span>Nakit kasalar</span><span className="text-emerald-400 text-[10px]">({filteredCashes.length})</span></div>
          {openSections.cash && (
            <div className="mt-2.5 pt-2.5 border-t border-slate-800 space-y-1 text-xs animate-in fade-in slide-in-from-top-2 duration-200" onClick={(e) => e.stopPropagation()}>
              {filteredCashes.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-4 border border-dashed border-slate-700/60 rounded-lg bg-slate-800/10 text-slate-500 shadow-inner mt-2 mb-1">
                  <Wallet size={20} className="mb-2 opacity-70 text-emerald-400 animate-bounce" />
                  <p className="text-[9px] font-bold text-slate-400">Kasa kaydı yok.</p>
                </div>
              ) : filteredCashes.map(cs => (
                  <div key={cs.id} className="py-1 flex justify-between items-center font-mono border-b border-slate-800/50 last:border-0"><span className="text-slate-300 font-sans font-medium truncate pr-2">{cs.name}</span><span className={`font-bold shrink-0 ${cs.balance >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{formatMoney(cs.balance, cs.currency).formatted}</span></div>
              ))}
            </div>
          )}
        </div>

        {/* Müşteri */}
        <div style={{ animation: 'fadeInUp 0.5s both 0.4s' }} onClick={() => toggleSection('customer')} className={`bg-[#0d1322] border rounded-xl p-3.5 shadow-md cursor-pointer transition-all hover:border-blue-500/60 hover:-translate-y-0.5 ${openSections.customer ? 'border-blue-500 ring-1 ring-blue-500' : 'border-slate-800/80'}`}>
          <div className="flex justify-between items-start mb-1">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">MÜŞTERİ ALACAKLARI</span>
            <div className="flex items-center gap-1.5"><div className="p-1 bg-blue-500/10 text-blue-400 rounded-md"><ArrowUpRight size={14} /></div>{openSections.customer ? <ChevronUp size={13} className="text-slate-400" /> : <ChevronDown size={13} className="text-slate-400" />}</div>
          </div>
          <div className="flex flex-col gap-0 z-10 font-mono mt-1 mb-0">
            <div className="flex items-baseline">
              <span className="text-xl font-black text-blue-400">{loading ? '...' : formatMoney(totalCustomerTry, 'TRY').integerPart}</span>
              <span className="text-xs font-bold text-blue-400/80">{loading ? '' : `,${formatMoney(totalCustomerTry, 'TRY').decimalPart}₺`}</span>
            </div>
          </div>
          <div className="text-[10px] text-slate-500 font-medium flex justify-between items-center mt-1.5"><span>Cariler</span><span className="text-blue-400 text-[10px]">({activeCustomers.length})</span></div>
          {openSections.customer && (
            <div className="mt-2.5 pt-2.5 border-t border-slate-800 space-y-1 text-xs animate-in fade-in slide-in-from-top-2 duration-200" onClick={(e) => e.stopPropagation()}>
              {activeCustomers.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-4 border border-dashed border-slate-700/60 rounded-lg bg-slate-800/10 text-slate-500 shadow-inner mt-2 mb-1">
                  <ArrowUpRight size={20} className="mb-2 opacity-70 text-blue-400 animate-bounce" />
                  <p className="text-[9px] font-bold text-slate-400">Aktif alacak yok.</p>
                </div>
              ) : activeCustomers.map(cust => {
                  const tryVal = getTryEquivalent(Number(cust.balance || 0), cust.currency || 'TRY')
                  return (
                    <div key={cust.id} className="py-1 flex justify-between items-center font-mono border-b border-slate-800/50 last:border-0">
                      <span className="text-slate-300 font-sans font-medium truncate pr-2 flex items-center gap-1.5">
                        {cust.name}
                        {cust.currency && cust.currency !== 'TRY' && (
                          <span className="text-[9px] px-1.5 py-0.2 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                            {formatMoney(cust.balance, (cust.currency as any) || 'TRY').formatted}
                          </span>
                        )}
                      </span>
                      <span className={`font-bold shrink-0 ${tryVal > 0 ? 'text-blue-400' : 'text-rose-400'}`}>{formatMoney(tryVal, 'TRY').formatted}</span>
                    </div>
                  )
              })}
            </div>
          )}
        </div>

        {/* STOK / DEPO */}
        <div style={{ animation: 'fadeInUp 0.5s both 0.45s' }} onClick={() => toggleSection('stock')} className={`bg-[#0d1322] border rounded-xl p-3.5 shadow-md cursor-pointer transition-all hover:border-teal-500/60 hover:-translate-y-0.5 ${openSections.stock ? 'border-teal-500 ring-1 ring-teal-500' : 'border-slate-800/80'}`}>
          <div className="flex justify-between items-start mb-1">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">TOPLAM DEPO / STOK</span>
            <div className="flex items-center gap-1.5"><div className="p-1 bg-teal-500/10 text-teal-400 rounded-md"><Package size={14} /></div>{openSections.stock ? <ChevronUp size={13} className="text-slate-400" /> : <ChevronDown size={13} className="text-slate-400" />}</div>
          </div>
          <div className="flex flex-col gap-0 z-10 font-mono mt-1 mb-0">
            <div className="flex items-baseline">
              <span className="text-xl font-black text-teal-400">{loading ? '...' : formatMoney(totalStockTry, 'TRY').integerPart}</span>
              <span className="text-xs font-bold text-teal-400/80">{loading ? '' : `,${formatMoney(totalStockTry, 'TRY').decimalPart}₺`}</span>
            </div>
          </div>
          <div className="text-[10px] text-slate-500 font-medium flex justify-between items-center mt-1.5"><span>Aktif depolar</span><span className="text-teal-400 text-[10px]">({filteredWarehouses.length})</span></div>
          {openSections.stock && (
            <div className="mt-2.5 pt-2.5 border-t border-slate-800 space-y-1 text-xs animate-in fade-in slide-in-from-top-2 duration-200" onClick={(e) => e.stopPropagation()}>
              {warehouseTotals.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-4 border border-dashed border-slate-700/60 rounded-lg bg-slate-800/10 text-slate-500 shadow-inner mt-2 mb-1">
                  <Package size={20} className="mb-2 opacity-70 text-teal-400 animate-bounce" />
                  <p className="text-[9px] font-bold text-slate-400">Aktif depo yok.</p>
                </div>
              ) : warehouseTotals.map(w => (
                  <div key={w.id} className="py-1 flex justify-between items-center font-mono border-b border-slate-800/50 last:border-0"><span className="text-slate-300 font-sans font-medium truncate pr-2">{w.name}</span><span className={`font-bold shrink-0 text-teal-400`}>{formatMoney(w.totalValue, 'TRY').formatted}</span></div>
              ))}
            </div>
          )}
        </div>

        {/* Kredi Kartı */}
        <div style={{ animation: 'fadeInUp 0.5s both 0.5s' }} onClick={() => toggleSection('card')} className={`bg-[#0d1322] border rounded-xl p-3.5 shadow-md cursor-pointer transition-all hover:border-rose-500/60 hover:-translate-y-0.5 ${openSections.card ? 'border-rose-500 ring-1 ring-rose-500' : 'border-slate-800/80'}`}>
          <div className="flex justify-between items-start">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">KREDİ KARTLARI BORÇ</span>
            <div className="flex items-center gap-1.5"><div className="p-1 bg-rose-500/10 text-rose-400 rounded-md"><CreditCard size={14} /></div>{openSections.card ? <ChevronUp size={13} className="text-slate-400" /> : <ChevronDown size={13} className="text-slate-400" />}</div>
          </div>
          <div className="my-2 font-mono flex items-baseline">
            <span className="text-xl font-black text-rose-400">{loading ? '...' : formatMoney(totalCreditTry, 'TRY').integerPart}</span>
            <span className="text-xs font-bold text-rose-400/80">{loading ? '' : `,${formatMoney(totalCreditTry, 'TRY').decimalPart}₺`}</span>
          </div>
          <div className="text-[10px] text-slate-500 font-medium flex justify-between items-center"><span>Kart ekstreleri</span><span className="text-rose-400 text-[10px]">({filteredCards.length})</span></div>
          {openSections.card && (
            <div className="mt-2.5 pt-2.5 border-t border-slate-800 space-y-1 text-xs animate-in fade-in slide-in-from-top-2 duration-200" onClick={(e) => e.stopPropagation()}>
              {filteredCards.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-4 border border-dashed border-slate-700/60 rounded-lg bg-slate-800/10 text-slate-500 shadow-inner mt-2 mb-1">
                  <CreditCard size={20} className="mb-2 opacity-70 text-rose-400 animate-bounce" />
                  <p className="text-[9px] font-bold text-slate-400">Kart kaydı yok.</p>
                </div>
              ) : filteredCards.map(c => (
                  <div key={c.id} className="py-1 flex justify-between items-center font-mono border-b border-slate-800/50 last:border-0"><span className="text-slate-300 font-sans font-medium truncate pr-2">{c.name}</span><span className="font-bold text-rose-400 shrink-0">{formatMoney(c.current_debt, 'TRY').formatted}</span></div>
              ))}
            </div>
          )}
        </div>

        {/* Banka Kredileri */}
        <div style={{ animation: 'fadeInUp 0.5s both 0.52s' }} onClick={() => toggleSection('loan')} className={`bg-[#0d1322] border rounded-xl p-3.5 shadow-md cursor-pointer transition-all hover:border-cyan-500/60 hover:-translate-y-0.5 ${openSections.loan ? 'border-cyan-500 ring-1 ring-cyan-500' : 'border-slate-800/80'}`}>
          <div className="flex justify-between items-start">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">BANKA KREDİLERİ BORÇ</span>
            <div className="flex items-center gap-1.5"><div className="p-1 bg-cyan-500/10 text-cyan-400 rounded-md"><BadgePercent size={14} /></div>{openSections.loan ? <ChevronUp size={13} className="text-slate-400" /> : <ChevronDown size={13} className="text-slate-400" />}</div>
          </div>
          <div className="my-2 font-mono flex items-baseline">
            <span className="text-xl font-black text-rose-400">{loading ? '...' : formatMoney(totalLoanDebtTry, 'TRY').integerPart}</span>
            <span className="text-xs font-bold text-rose-400/80">{loading ? '' : `,${formatMoney(totalLoanDebtTry, 'TRY').decimalPart}₺`}</span>
          </div>
          <div className="text-[10px] text-slate-500 font-medium flex justify-between items-center"><span>Aktif Krediler</span><span className="text-cyan-400 text-[10px]">({filteredLoans.length})</span></div>
          {openSections.loan && (
            <div className="mt-2.5 pt-2.5 border-t border-slate-800 space-y-1 text-xs animate-in fade-in slide-in-from-top-2 duration-200" onClick={(e) => e.stopPropagation()}>
              {filteredLoans.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-4 border border-dashed border-slate-700/60 rounded-lg bg-slate-800/10 text-slate-500 shadow-inner mt-2 mb-1">
                  <BadgePercent size={20} className="mb-2 opacity-70 text-cyan-400 animate-bounce" />
                  <p className="text-[9px] font-bold text-slate-400">Aktif kredi yok.</p>
                </div>
              ) : filteredLoans.map(l => (
                  <div key={l.id} className="py-1 flex justify-between items-center font-mono border-b border-slate-800/50 last:border-0">
                    <span className="text-slate-300 font-sans font-medium truncate pr-2">{l.bank_name} - {l.loan_name}</span>
                    <span className="font-bold text-rose-400 shrink-0">{formatMoney(l.remaining_principal, 'TRY').formatted}</span>
                  </div>
              ))}
            </div>
          )}
        </div>

        {/* Tedarikçi */}
        <div style={{ animation: 'fadeInUp 0.5s both 0.55s' }} onClick={() => toggleSection('supplier')} className={`bg-[#0d1322] border rounded-xl p-3.5 shadow-md cursor-pointer transition-all hover:border-amber-500/60 hover:-translate-y-0.5 ${openSections.supplier ? 'border-amber-500 ring-1 ring-amber-500' : 'border-slate-800/80'}`}>
          <div className="flex justify-between items-start mb-1">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">TEDARİKÇİ BORÇLARI</span>
            <div className="flex items-center gap-1.5"><div className="p-1 bg-amber-500/10 text-amber-400 rounded-md"><ArrowDownLeft size={14} /></div>{openSections.supplier ? <ChevronUp size={13} className="text-slate-400" /> : <ChevronDown size={13} className="text-slate-400" />}</div>
          </div>
          <div className="flex flex-col gap-0 z-10 font-mono mt-1 mb-0">
            <div className="flex items-baseline">
              <span className="text-xl font-black text-amber-400">{loading ? '...' : formatMoney(totalSupplierTry, 'TRY').integerPart}</span>
              <span className="text-xs font-bold text-amber-400/80">{loading ? '' : `,${formatMoney(totalSupplierTry, 'TRY').decimalPart}₺`}</span>
            </div>
          </div>
          <div className="text-[10px] text-slate-500 font-medium flex justify-between items-center mt-1.5"><span>Tedarikçiler</span><span className="text-amber-400 text-[10px]">({activeSuppliers.length})</span></div>
          {openSections.supplier && (
            <div className="mt-2.5 pt-2.5 border-t border-slate-800 space-y-1 text-xs animate-in fade-in slide-in-from-top-2 duration-200" onClick={(e) => e.stopPropagation()}>
              {activeSuppliers.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-4 border border-dashed border-slate-700/60 rounded-lg bg-slate-800/10 text-slate-500 shadow-inner mt-2 mb-1">
                  <ArrowDownLeft size={20} className="mb-2 opacity-70 text-amber-400 animate-bounce" />
                  <p className="text-[9px] font-bold text-slate-400">Aktif borç yok.</p>
                </div>
              ) : activeSuppliers.map(sup => {
                  const tryVal = getTryEquivalent(Number(sup.balance || 0), sup.currency || 'TRY')
                  return (
                    <div key={sup.id} className="py-1 flex justify-between items-center font-mono border-b border-slate-800/50 last:border-0">
                      <span className="text-slate-300 font-sans font-medium truncate pr-2 flex items-center gap-1.5">
                        {sup.company_name}
                        {sup.currency && sup.currency !== 'TRY' && (
                          <span className="text-[9px] px-1.5 py-0.2 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                            {formatMoney(sup.balance, (sup.currency as any) || 'TRY').formatted}
                          </span>
                        )}
                      </span>
                      <span className="font-bold text-amber-400 shrink-0">{formatMoney(tryVal, 'TRY').formatted}</span>
                    </div>
                  )
              })}
            </div>
          )}
        </div>

        {/* TİCARİ GİDERLER */}
        <div style={{ animation: 'fadeInUp 0.5s both 0.6s' }} onClick={() => toggleSection('comm')} className={`bg-[#0d1322] border rounded-xl p-3.5 shadow-md cursor-pointer transition-all hover:border-purple-500/60 hover:-translate-y-0.5 ${openSections.comm ? 'border-purple-500 ring-1 ring-purple-500' : 'border-slate-800/80'}`}>
          <div className="flex justify-between items-start mb-1">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">TİCARİ GİDERLER</span>
            <div className="flex items-center gap-1.5"><div className="p-1 bg-purple-500/10 text-purple-400 rounded-md"><Building size={14} /></div>{openSections.comm ? <ChevronUp size={13} className="text-slate-400" /> : <ChevronDown size={13} className="text-slate-400" />}</div>
          </div>
          <div className="my-2 font-mono flex items-baseline">
            <span className="text-xl font-black text-purple-400">{loading ? '...' : formatMoney(totalCommExpTry, 'TRY').integerPart}</span>
            <span className="text-xs font-bold text-purple-400/80">{loading ? '' : `,${formatMoney(totalCommExpTry, 'TRY').decimalPart}₺`}</span>
          </div>
          <div className="text-[10px] text-slate-500 font-medium flex justify-between items-center"><span>Şirket Bazlı (Tüm Zamanlar)</span></div>
          {openSections.comm && (
            <div className="mt-2.5 pt-2.5 border-t border-slate-800 space-y-1 text-xs animate-in fade-in slide-in-from-top-2 duration-200" onClick={(e) => e.stopPropagation()}>
              {commExpBreakdown.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-4 border border-dashed border-slate-700/60 rounded-lg bg-slate-800/10 text-slate-500 shadow-inner mt-2 mb-1">
                  <Building size={20} className="mb-2 opacity-70 text-purple-400 animate-bounce" />
                  <p className="text-[9px] font-bold text-slate-400">Gider kaydı yok.</p>
                </div>
              ) : commExpBreakdown.map(c => (
                  <div key={c.id} className="py-1 flex justify-between items-center font-mono border-b border-slate-800/50 last:border-0"><span className="text-slate-300 font-sans font-medium truncate pr-2">{c.name}</span><span className="font-bold shrink-0 text-purple-400">{formatMoney(c.total, 'TRY').formatted}</span></div>
              ))}
            </div>
          )}
        </div>

        {/* ŞAHSİ GİDERLER (Yalnızca Yönetici Görür) */}
        {isAdmin && (
          <div style={{ animation: 'fadeInUp 0.5s both 0.65s' }} onClick={() => toggleSection('pers')} className={`bg-[#0d1322] border rounded-xl p-3.5 shadow-md cursor-pointer transition-all hover:border-slate-400/60 hover:-translate-y-0.5 ${openSections.pers ? 'border-slate-500 ring-1 ring-slate-500' : 'border-slate-800/80'}`}>
            <div className="flex justify-between items-start mb-1">
              <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">ŞAHSİ GİDERLER</span>
              <div className="flex items-center gap-1.5"><div className="p-1 bg-slate-500/10 text-slate-300 rounded-md"><HomeIcon size={14} /></div>{openSections.pers ? <ChevronUp size={13} className="text-slate-400" /> : <ChevronDown size={13} className="text-slate-400" />}</div>
            </div>
            <div className="my-2 font-mono flex items-baseline">
              <span className="text-xl font-black text-slate-300">{loading ? '...' : formatMoney(totalPersExpTry, 'TRY').integerPart}</span>
              <span className="text-xs font-bold text-slate-300/80">{loading ? '' : `,${formatMoney(totalPersExpTry, 'TRY').decimalPart}₺`}</span>
            </div>
            <div className="text-[10px] text-slate-500 font-medium flex justify-between items-center"><span>Kategori Bazlı (Tüm Zamanlar)</span></div>
            {openSections.pers && (
              <div className="mt-2.5 pt-2.5 border-t border-slate-800 space-y-1 text-xs animate-in fade-in slide-in-from-top-2 duration-200" onClick={(e) => e.stopPropagation()}>
                {persExpBreakdown.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-4 border border-dashed border-slate-700/60 rounded-lg bg-slate-800/10 text-slate-500 shadow-inner mt-2 mb-1">
                    <HomeIcon size={20} className="mb-2 opacity-70 text-slate-400 animate-bounce" />
                    <p className="text-[9px] font-bold text-slate-400">Gider kaydı yok.</p>
                  </div>
                ) : persExpBreakdown.map(c => (
                    <div key={c.id} className="py-1 flex justify-between items-center font-mono border-b border-slate-800/50 last:border-0"><span className="text-slate-300 font-sans font-medium truncate pr-2">{c.name}</span><span className="font-bold shrink-0 text-slate-300">{formatMoney(c.total, 'TRY').formatted}</span></div>
                ))}
              </div>
            )}
          </div>
        )}

      </div>

      {/* ========================================================================= */}
      {/* --- ALT ALANIN ALTINA ALINAN: SON İŞLEM AKIŞI (GENİŞ TABLO & AKIŞ) --- */}
      {/* ========================================================================= */}
      <div style={{ animation: 'fadeInUp 0.5s both 0.3s' }} className="bg-[#0d1322] border border-slate-800/80 rounded-xl shadow-xl overflow-hidden flex flex-col">
        {/* Üst Başlık, Filtre Sekmeleri ve Arama */}
        <div className="p-3 bg-[#0a0f1d] border-b border-slate-800/80 flex flex-col md:flex-row justify-between items-start md:items-center gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-emerald-500/10 text-emerald-400 rounded-lg border border-emerald-500/20">
              <Activity size={16} />
            </div>
            <div>
              <h3 className="text-white font-bold text-sm tracking-wide flex items-center gap-2">
                Son İşlem Akışı
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 font-mono font-normal">
                  {filteredRecentTransactions.length} Hareket
                </span>
              </h3>
              <p className="text-[10px] text-slate-400">Müşteri, tedarikçi, masraf ve teknik servis son hareket dökümü</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            {/* Modül Filtre Hapları */}
            <div className="flex items-center bg-[#070b14] border border-slate-800 rounded-lg p-0.5 text-[10px] font-bold">
              <button
                onClick={() => setRecentModuleFilter('all')}
                className={`px-2 py-1 rounded transition-colors cursor-pointer ${recentModuleFilter === 'all' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'}`}
              >
                Tümü
              </button>
              <button
                onClick={() => setRecentModuleFilter('customer')}
                className={`px-2 py-1 rounded transition-colors cursor-pointer flex items-center gap-1 ${recentModuleFilter === 'customer' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-400 hover:text-blue-300'}`}
              >
                <Users size={11} /> Müşteri
              </button>
              <button
                onClick={() => setRecentModuleFilter('supplier')}
                className={`px-2 py-1 rounded transition-colors cursor-pointer flex items-center gap-1 ${recentModuleFilter === 'supplier' ? 'bg-amber-600 text-white shadow-xs' : 'text-slate-400 hover:text-amber-300'}`}
              >
                <Building2 size={11} /> Tedarikçi
              </button>
              <button
                onClick={() => setRecentModuleFilter('expense')}
                className={`px-2 py-1 rounded transition-colors cursor-pointer flex items-center gap-1 ${recentModuleFilter === 'expense' ? 'bg-purple-600 text-white shadow-xs' : 'text-slate-400 hover:text-purple-300'}`}
              >
                <CreditCard size={11} /> Gider
              </button>
              <button
                onClick={() => setRecentModuleFilter('technical-service')}
                className={`px-2 py-1 rounded transition-colors cursor-pointer flex items-center gap-1 ${recentModuleFilter === 'technical-service' ? 'bg-teal-600 text-white shadow-xs' : 'text-slate-400 hover:text-teal-300'}`}
              >
                <Wrench size={11} /> Servis
              </button>
            </div>

            {/* Arama Input'u */}
            <div className="relative flex-1 sm:w-56">
              <Search size={12} className="absolute left-2.5 top-2.5 text-slate-500" />
              <input
                type="text"
                placeholder="İşlem veya cari ara..."
                value={recentSearch}
                onChange={(e) => setRecentSearch(e.target.value)}
                className="w-full bg-[#070b14] border border-slate-800 text-white text-[11px] pl-7 pr-7 py-1.5 rounded-lg focus:outline-none focus:border-indigo-500"
              />
              {recentSearch && (
                <button onClick={() => setRecentSearch('')} className="absolute right-2 top-2 text-slate-500 hover:text-white cursor-pointer">
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Tablo Görünümü */}
        <div className="max-h-[380px] overflow-y-auto custom-scrollbar">
          {filteredRecentTransactions.length === 0 ? (
            <div className="flex flex-col items-center justify-center p-8 text-slate-500 text-center">
              <Activity size={28} className="mb-2 opacity-50 text-slate-400" />
              <p className="text-xs font-bold text-slate-300">İşlem Hareketi Bulunamadı</p>
              <p className="text-[10px] text-slate-500 mt-0.5">Seçilen filtre ve arama kriterlerine uygun kayıt bulunmuyor.</p>
            </div>
          ) : (
            <table className="w-full text-left text-[11px] border-collapse">
              <thead className="sticky top-0 bg-[#0a0f1d] z-10 text-[10px] text-slate-400 border-b border-slate-800/80 shadow-xs">
                <tr>
                  <th className="py-2.5 px-3 font-semibold w-28">Tarih</th>
                  <th className="py-2.5 px-3 font-semibold w-36">İşlem Türü</th>
                  <th className="py-2.5 px-3 font-semibold">Açıklama</th>
                  <th className="py-2.5 px-3 font-semibold w-40">Merkez</th>
                  <th className="py-2.5 px-3 font-semibold text-right w-36">Tutar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/40">
                {filteredRecentTransactions.map((tx, idx) => {
                  let icon, colorClass, sign, typeName, typeBadge
                  if (tx.module === 'expense') {
                    icon = <ArrowDownRightFromSquare size={12} />
                    colorClass = 'text-purple-400'
                    sign = '-'
                    typeName = 'Gider / Masraf'
                    typeBadge = 'bg-purple-950/60 text-purple-300 border-purple-800/50'
                  } else if (tx.module === 'customer') {
                    if (tx.type === 'in') {
                      icon = <ArrowUpRightFromSquare size={12} />
                      colorClass = 'text-blue-400'
                      sign = '+'
                      typeName = 'Müşteri Fatura'
                      typeBadge = 'bg-blue-950/60 text-blue-300 border-blue-800/50'
                    } else {
                      icon = <Wallet size={12} />
                      colorClass = 'text-emerald-400'
                      sign = '+'
                      typeName = 'Müşteri Tahsilat'
                      typeBadge = 'bg-emerald-950/60 text-emerald-300 border-emerald-800/50'
                    }
                  } else if (tx.module === 'supplier') {
                    if (tx.type === 'debt') {
                      icon = <ArrowDownRightFromSquare size={12} />
                      colorClass = 'text-amber-400'
                      sign = '-'
                      typeName = 'Tedarikçi Alış'
                      typeBadge = 'bg-amber-950/60 text-amber-300 border-amber-800/50'
                    } else {
                      icon = <Wallet size={12} />
                      colorClass = 'text-rose-400'
                      sign = '-'
                      typeName = 'Tedarikçi Ödeme'
                      typeBadge = 'bg-rose-950/60 text-rose-300 border-rose-800/50'
                    }
                  } else if (tx.module === 'technical-service') {
                    icon = <Wrench size={12} />
                    colorClass = 'text-teal-400'
                    sign = '+'
                    typeName = 'Servis Teslimat'
                    typeBadge = 'bg-teal-950/60 text-teal-300 border-teal-800/50'
                  }

                  const comp = companies.find(c => c.id === tx.companyId)

                  return (
                    <tr
                      key={tx.id}
                      className="hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="py-2.5 px-3 font-mono text-slate-400 whitespace-nowrap">
                        {formatDateTR(tx.date)}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`inline-flex items-center gap-1.5 text-[9px] px-2 py-0.5 rounded-md border font-bold ${typeBadge}`}>
                          {icon} {typeName}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-200 truncate max-w-[450px]" title={tx.description}>
                          {tx.description}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="text-[10px] text-slate-400 font-medium truncate block max-w-[140px]">
                          {comp?.name || 'Holding / Ortak'}
                        </span>
                      </td>
                      <td className={`py-2.5 px-3 text-right font-mono font-bold text-xs ${colorClass}`}>
                        {sign}{formatMoney(tx.amountTry, 'TRY').formatted}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* ORTAK KART MAHSUP VİRMAN MODALI */}
      {settleModalOpen && settlingItem && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 z-[99999] animate-in fade-in duration-200">
          <div className="bg-[#0f172a] border border-slate-800 rounded-xl w-full max-w-md p-5 shadow-2xl animate-in zoom-in-95 duration-200 text-xs">
            <div className="flex justify-between items-center mb-3 pb-3 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <ArrowRightLeft size={16} className="text-amber-400" /> Ortak Kart Mahsup Virmanı
              </h3>
              <button onClick={() => setSettleModalOpen(false)} className="text-slate-400 hover:text-white transition-colors">
                <X size={18} />
              </button>
            </div>

            <div className="bg-amber-950/20 border border-amber-500/30 rounded-lg p-3 mb-4 space-y-1.5">
              <div className="flex items-center justify-between text-amber-200 font-bold">
                <span className="truncate max-w-[260px]">{settlingItem.title}</span>
                <span className="font-mono text-sm">{formatMoney(settlingItem.amount, settlingItem.currency).formatted}</span>
              </div>
              <div className="text-[11px] text-amber-400/80">
                Bu tutar ortak/merkez kredi kartı (<span className="text-white font-semibold">{settlingItem.cardName}</span>) ile ödenmiştir. 
                Şirket bütçesinden karta veya şahsi hesabınıza aktarım yaparak bu mahsubu kapatabilirsiniz.
              </div>
            </div>

            <form onSubmit={handleExecuteSettlement} className="space-y-4">
              {/* Mahsup Türü / Hedefi Seçimi */}
              <div>
                <label className="block text-slate-300 mb-1.5 text-xs font-semibold uppercase tracking-wider">
                  Mahsup Hedefi (Para Nereye Aktarılacak?)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSettleTargetMode('card')}
                    className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                      settleTargetMode === 'card'
                        ? 'bg-amber-500/15 border-amber-500/60 text-amber-200 ring-1 ring-amber-500/30'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-bold text-xs">
                      <CreditCard size={14} className={settleTargetMode === 'card' ? 'text-amber-400' : 'text-slate-400'} />
                      Kredi Kartına Öde
                    </div>
                    <div className="text-[10px] mt-1 text-slate-400 leading-tight">
                      Ekstre henüz ödenmediyse, şirket parası doğrudan kart borcunu düşürür.
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSettleTargetMode('personal')
                      const pBanks = banks.filter(b => !b.company_id || companies.find(c => c.id === b.company_id)?.is_personal)
                      if (!settleTargetId && pBanks.length > 0) {
                        setSettleTargetId(pBanks[0].id)
                      }
                    }}
                    className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                      settleTargetMode === 'personal'
                        ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-200 ring-1 ring-emerald-500/30'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-bold text-xs">
                      <User size={14} className={settleTargetMode === 'personal' ? 'text-emerald-400' : 'text-slate-400'} />
                      Şahsi Hesabıma İade Et
                    </div>
                    <div className="text-[10px] mt-1 text-slate-400 leading-tight">
                      Ekstreyi siz ödediyseniz, şirket parası şahsi hesabınıza/kasanıza aktarılır.
                    </div>
                  </button>
                </div>
              </div>

              {/* Eğer Şahsi Hesaba İade seçildiyse: Şahsi Banka / Kasa Seçimi */}
              {settleTargetMode === 'personal' && (
                <div className="bg-emerald-950/20 border border-emerald-500/30 rounded-lg p-3 space-y-2.5">
                  <div className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                    <User size={13} /> İadenin Yatırılacağı Şahsi Hesap
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSettleTargetType('bank')
                        const pBanks = banks.filter(b => !b.company_id || companies.find(c => c.id === b.company_id)?.is_personal)
                        setSettleTargetId(pBanks[0]?.id || '')
                      }}
                      className={`p-1.5 text-xs rounded border font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        settleTargetType === 'bank' ? 'bg-emerald-600 border-emerald-500 text-white' : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Landmark size={12} /> Şahsi Banka Hesabı
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSettleTargetType('cash')
                        const pCashes = cashes.filter(c => !c.company_id || companies.find(comp => comp.id === c.company_id)?.is_personal)
                        setSettleTargetId(pCashes[0]?.id || '')
                      }}
                      className={`p-1.5 text-xs rounded border font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        settleTargetType === 'cash' ? 'bg-emerald-600 border-emerald-500 text-white' : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Wallet size={12} /> Şahsi Kasa
                    </button>
                  </div>

                  <div>
                    <select
                      value={settleTargetId}
                      onChange={(e) => setSettleTargetId(e.target.value)}
                      required
                      className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                    >
                      <option value="">Seçiniz...</option>
                      {settleTargetType === 'bank' ? (
                        banks
                          .filter(b => !b.company_id || companies.find(c => c.id === b.company_id)?.is_personal)
                          .map(b => (
                            <option key={b.id} value={b.id}>
                              {b.bank_name} - {b.account_name} (Bakiye: {formatMoney(b.balance, b.currency).formatted})
                            </option>
                          ))
                      ) : (
                        cashes
                          .filter(c => !c.company_id || companies.find(comp => comp.id === c.company_id)?.is_personal)
                          .map(c => (
                            <option key={c.id} value={c.id}>
                              {c.name} (Bakiye: {formatMoney(c.balance, c.currency).formatted})
                            </option>
                          ))
                      )}
                    </select>
                  </div>
                  <p className="text-[10px] text-emerald-400/80">
                    💡 Kredi kartı borcu değiştirilmez. Şirket parası doğrudan şahsi hesabınıza aktarılır ve mahsup kapatılır.
                  </p>
                </div>
              )}

              {/* Çıkış Yapılacak Şirket Kaynağı */}
              <div>
                <label className="block text-slate-400 mb-1 text-xs font-semibold uppercase tracking-wider">
                  Şirket Ödemesinin Çıkacağı Hesap
                </label>
                <div className="grid grid-cols-2 gap-2 mb-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSettleSourceType('cash')
                      const c = cashes.filter(x => x.company_id === settlingItem.companyId)
                      setSettleSourceId(c[0]?.id || '')
                    }}
                    className={`p-2 rounded-lg border font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      settleSourceType === 'cash' ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Wallet size={13} /> Mağaza / Şirket Kasası
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSettleSourceType('bank')
                      const b = banks.filter(x => x.company_id === settlingItem.companyId)
                      setSettleSourceId(b[0]?.id || '')
                    }}
                    className={`p-2 rounded-lg border font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      settleSourceType === 'bank' ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Landmark size={13} /> Şirket Banka Hesabı
                  </button>
                </div>

                <select
                  value={settleSourceId}
                  onChange={(e) => setSettleSourceId(e.target.value)}
                  required
                  className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="">Seçiniz...</option>
                  {settleSourceType === 'cash' ? (
                    cashes
                      .filter(c => c.company_id === settlingItem.companyId)
                      .map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name} (Bakiye: {formatMoney(c.balance, c.currency).formatted})
                        </option>
                      ))
                  ) : (
                    banks
                      .filter(b => b.company_id === settlingItem.companyId)
                      .map(b => (
                        <option key={b.id} value={b.id}>
                          {b.bank_name} - {b.account_name} (Bakiye: {formatMoney(b.balance, b.currency).formatted})
                        </option>
                      ))
                  )}
                </select>
                {((settleSourceType === 'cash' && cashes.filter(c => c.company_id === settlingItem.companyId).length === 0) ||
                  (settleSourceType === 'bank' && banks.filter(b => b.company_id === settlingItem.companyId).length === 0)) && (
                  <p className="text-[10px] text-rose-400 mt-1">Bu şirkete ait tanımlı {settleSourceType === 'cash' ? 'kasa' : 'banka hesabı'} bulunamadı.</p>
                )}
              </div>

              <div>
                <label className="block text-slate-400 mb-1 text-xs font-semibold uppercase tracking-wider">İşlem Tarihi</label>
                <input
                  type="date"
                  value={settleDate}
                  onChange={(e) => setSettleDate(e.target.value)}
                  required
                  className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-indigo-500 font-mono text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setSettleModalOpen(false)}
                  disabled={settleLoading}
                  className="px-4 py-2 rounded-lg text-slate-400 hover:bg-slate-800 transition-colors text-sm cursor-pointer"
                >
                  Vazgeç
                </button>
                <button
                  type="submit"
                  disabled={settleLoading || !settleSourceId || (settleTargetMode === 'personal' && !settleTargetId)}
                  className="bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white px-5 py-2 rounded-lg font-bold transition-all shadow-lg shadow-amber-900/20 flex items-center gap-1.5 text-sm cursor-pointer"
                >
                  {settleLoading ? 'İşleniyor...' : settleTargetMode === 'personal' ? 'İadeyi Onayla ve Kapat' : 'Virmanı Onayla ve Kapat'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <Toaster position="bottom-right" />

      <style jsx global>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes fadeSlideRight {
          from { opacity: 0; transform: translateX(-15px); }
          to { opacity: 1; transform: translateX(0); }
        }
      `}</style>
    </div>
  )
}