'use client'

import { useEffect, useState, useMemo } from 'react'
import { supabase } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetch-all'
import { formatMoney } from '@/lib/utils'
import toast, { Toaster } from 'react-hot-toast'
import { 
  Receipt, Plus, Trash2, Edit3, Search, Tags, Landmark, Wallet, CreditCard, 
  PieChart, Building, Home, AlertTriangle, RefreshCw, Calendar, CheckCircle2, 
  Clock, Zap, ArrowRight, X, ChevronRight, Filter, Sparkles, Layers, DollarSign,
  AlertCircle, Check, ArrowUpRight, List, LayoutGrid, ArrowRightLeft, User
} from 'lucide-react'
import { logActivity } from '@/lib/audit'
import { syncPosExpenseCopy } from '@/lib/pos-expense-sync'
import { useAuth } from '@/lib/auth-context'
import { useCompany } from '@/lib/company-context'
import { getExpensePeriodKey } from '@/lib/expense-months'
import { needsCardSettlement } from '@/lib/card-settlement'

export type CategoryType = 'fixed' | 'variable'

export type Category = { 
  id: string
  name: string
  type: CategoryType 
  company_id?: string | null
}

export type RecurringTemplate = {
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

type Company = { id: string; name: string; is_personal: boolean }
type BankAccount = { id: string; bank_name: string; account_name: string; balance: number; currency: string; company_id?: string | null }
type CashRegister = { id: string; name: string; balance: number; currency: string; company_id?: string | null }
type CreditCardItem = { id: string; name: string; current_debt: number; company_id?: string | null }

type ExpenseTransaction = {
  id: string
  category_id: string
  company_id: string
  tx_date: string
  description: string
  amount: number
  currency: string
  exchange_rate: number
  payment_source_type: string
  payment_source_id: string
  transfer_id?: string
  category?: { name: string }
  company?: { name: string; is_personal: boolean }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function getLocalTodayISO() { 
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}` 
}

function formatDateTR(dateStr: string) { 
  if (!dateStr) return ''
  const parts = dateStr.split('-')
  if (parts.length === 3) return `${parts[2]}.${parts[1]}.${parts[0]}`
  return dateStr 
}

export type ExpenseDateFilter = 'all' | 'today' | 'thisWeek' | 'thisMonth' | 'lastMonth' | 'custom'

function getPeriodDates(period: ExpenseDateFilter, customStart?: string, customEnd?: string): { start?: string; end?: string } {
  const now = new Date()
  const toISO = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

  if (period === 'today') {
    const today = toISO(now)
    return { start: today, end: today }
  }

  if (period === 'thisWeek') {
    const day = now.getDay() // 0 = Sunday, 1 = Monday
    const diffToMonday = (day === 0 ? -6 : 1) - day
    const monday = new Date(now)
    monday.setDate(now.getDate() + diffToMonday)
    const sunday = new Date(monday)
    sunday.setDate(monday.getDate() + 6)
    return { start: toISO(monday), end: toISO(sunday) }
  }

  if (period === 'thisMonth') {
    const year = now.getFullYear()
    const month = now.getMonth() + 1
    const lastDay = new Date(year, month, 0).getDate()
    return {
      start: `${year}-${String(month).padStart(2, '0')}-01`,
      end: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
    }
  }

  if (period === 'lastMonth') {
    const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    const year = lastMonthDate.getFullYear()
    const month = lastMonthDate.getMonth() + 1
    const lastDay = new Date(year, month, 0).getDate()
    return {
      start: `${year}-${String(month).padStart(2, '0')}-01`,
      end: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
    }
  }

  if (period === 'custom') {
    return {
      start: customStart || undefined,
      end: customEnd || undefined
    }
  }

  return { start: undefined, end: undefined }
}

function parseCategoryRow(id: string, rawName: string): { category: Category | null; template: RecurringTemplate | null } {
  if (rawName.startsWith('REC_TEMPLATE::')) {
    try {
      const jsonStr = rawName.slice('REC_TEMPLATE::'.length)
      const parsed = JSON.parse(jsonStr)
      return {
        category: null,
        template: {
          id,
          title: parsed.title || 'Sabit Gider',
          company_id: parsed.company_id || '',
          category_id: parsed.category_id || '',
          amount: Number(parsed.amount) || 0,
          currency: parsed.currency || 'TRY',
          due_day: parsed.due_day !== undefined && parsed.due_day !== null ? Number(parsed.due_day) : 1,
          default_source_type: parsed.default_source_type || undefined,
          default_source_id: parsed.default_source_id || undefined,
          note: parsed.note || '',
          start_month: parsed.start_month || undefined,
          skipped_months: Array.isArray(parsed.skipped_months) ? parsed.skipped_months : []
        }
      }
    } catch (e) {
      console.error('Error parsing recurring template:', e)
      return { category: null, template: null }
    }
  }

  let type: CategoryType = 'variable'
  let cleanName = rawName
  let companyId: string | null = null

  if (rawName.startsWith('fixed::')) {
    type = 'fixed'
    cleanName = rawName.slice('fixed::'.length)
  } else if (rawName.startsWith('variable::')) {
    type = 'variable'
    cleanName = rawName.slice('variable::'.length)
  }

  // Eğer cleanName içinde company_id varsa: örn. [company_id]::KategoriAdı veya UUID::KategoriAdı
  if (cleanName.includes('::')) {
    const parts = cleanName.split('::')
    if (UUID_REGEX.test(parts[0])) {
      companyId = parts[0]
      cleanName = parts.slice(1).join('::')
    }
  }

  if (type === 'variable' && !rawName.startsWith('variable::')) {
    // Akıllı varsayılan
    const lower = cleanName.toLowerCase()
    if (lower.includes('kira') || lower.includes('fatura') || lower.includes('elektrik') || lower.includes('su') || lower.includes('doğalgaz') || lower.includes('maaş') || lower.includes('vergi') || lower.includes('aidat') || lower.includes('sgk') || lower.includes('muhasebe') || lower.includes('abonelik') || lower.includes('internet')) {
      type = 'fixed'
    } else {
      type = 'variable'
    }
  }

  return {
    category: { id, name: cleanName, type, company_id: companyId },
    template: null
  }
}

export default function ExpensesPage() {
  const { profile, isAdmin } = useAuth()
  const isRestricted = !isAdmin && !!profile?.allowed_companies && profile.allowed_companies.length > 0

  const [categories, setCategories] = useState<Category[]>([])
  const [recurringTemplates, setRecurringTemplates] = useState<RecurringTemplate[]>([])
  const [companies, setCompanies] = useState<Company[]>([])
  const [expenses, setExpenses] = useState<ExpenseTransaction[]>([])
  const [searchTerm, setSearchTerm] = useState('')
  const { selectedCompanyId, matchesCompany } = useCompany()
  const [selectedCompanyFilter, setSelectedCompanyFilter] = useState<string>('all')

  // Üst bardaki küresel merkez seçimi değiştiğinde gider filtresini senkronize et
  useEffect(() => {
    if (selectedCompanyId && selectedCompanyId !== 'multiple') {
      setSelectedCompanyFilter(selectedCompanyId)
    } else if (selectedCompanyId === 'all') {
      setSelectedCompanyFilter('all')
    }
  }, [selectedCompanyId])
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('all')
  const [datePeriodFilter, setDatePeriodFilter] = useState<ExpenseDateFilter>('all')
  const [customStartDate, setCustomStartDate] = useState<string>('')
  const [customEndDate, setCustomEndDate] = useState<string>('')

  const [banks, setBanks] = useState<BankAccount[]>([])
  const [cashes, setCashes] = useState<CashRegister[]>([])
  const [cards, setCards] = useState<CreditCardItem[]>([])
  const [allCards, setAllCards] = useState<CreditCardItem[]>([])
  // card_transactions'ta transfer_id kolonu yok; EXP-SETTLE eşleşmesi açıklamadaki [EXP-SETTLE-<id>] etiketiyle yapılır
  const [cardTxs, setCardTxs] = useState<{ id: string; card_id: string; amount: number; tx_type: string; transfer_id?: string; tx_date: string; description?: string }[]>([])
  const [rates, setRates] = useState<{ USD: number; EUR: number }>({ USD: 34.25, EUR: 37.80 })

  // Ortak Kart Mahsup Virman Modalı State
  const [settleModalOpen, setSettleModalOpen] = useState(false)
  const [settlingExpense, setSettlingExpense] = useState<{
    id: string
    title: string
    amount: number
    currency: string
    companyId: string
    companyName: string
    cardId: string
    cardName: string
  } | null>(null)
  const [settleSourceType, setSettleSourceType] = useState<'cash' | 'bank'>('cash')
  const [settleSourceId, setSettleSourceId] = useState('')
  const [settleTargetMode, setSettleTargetMode] = useState<'card' | 'personal'>('card')
  const [settleTargetType, setSettleTargetType] = useState<'bank' | 'cash'>('bank')
  const [settleTargetId, setSettleTargetId] = useState('')
  const [settledTransferKeys, setSettledTransferKeys] = useState<Set<string>>(new Set())
  const [settleDate, setSettleDate] = useState(getLocalTodayISO())
  const [settleLoading, setSettleLoading] = useState(false)

  // Sol Panel Sekmesi: 'templates' (Sabit Şablonlar) veya 'categories' (Gider Kategorileri)
  const [activeLeftTab, setActiveLeftTab] = useState<'templates' | 'categories'>('templates')
  const [categoryTypeFilter, setCategoryTypeFilter] = useState<'all' | 'fixed' | 'variable'>('all')

  // Kategori Modalı State
  const [isCatModalOpen, setIsCatModalOpen] = useState(false)
  const [editingCatId, setEditingCatId] = useState<string | null>(null)
  const [newCatName, setNewCatName] = useState('')
  const [newCatType, setNewCatType] = useState<CategoryType>('fixed')
  const [newCatCompanyId, setNewCatCompanyId] = useState<string>('')

  // Sabit Gider Şablon Modalı State
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false)
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null)
  const [tmplTitle, setTmplTitle] = useState('')
  const [tmplCompanyId, setTmplCompanyId] = useState('')
  const [tmplCategoryId, setTmplCategoryId] = useState('')
  const [tmplAmount, setTmplAmount] = useState('')
  const [tmplCurrency, setTmplCurrency] = useState<'TRY' | 'USD' | 'EUR'>('TRY')
  const [tmplDueDay, setTmplDueDay] = useState('1')
  const [tmplSourceType, setTmplSourceType] = useState<'' | 'card' | 'bank' | 'cash'>('card')
  const [tmplSourceId, setTmplSourceId] = useState('')
  const [tmplNote, setTmplNote] = useState('')
  const [tmplStartMonth, setTmplStartMonth] = useState('')
  const [tmplSkippedMonths, setTmplSkippedMonths] = useState<string[]>([])

  // Hızlı Öde Modalı State (Kredi Kartı Destekli)
  const [isQuickPayModalOpen, setIsQuickPayModalOpen] = useState(false)
  const [quickPayTemplate, setQuickPayTemplate] = useState<RecurringTemplate | null>(null)
  const todayISO = getLocalTodayISO()
  const [quickPayDate, setQuickPayDate] = useState(todayISO)
  const [quickPayAmount, setQuickPayAmount] = useState('')
  const [quickPayCurrency, setQuickPayCurrency] = useState<'TRY' | 'USD' | 'EUR'>('TRY')
  const [quickPayExchangeRate, setQuickPayExchangeRate] = useState('1')
  const [quickPaySourceType, setQuickPaySourceType] = useState<'card' | 'bank' | 'cash'>('card')
  const [quickPaySourceId, setQuickPaySourceId] = useState('')
  const [quickPayDesc, setQuickPayDesc] = useState('')
  const [quickPayCompanyId, setQuickPayCompanyId] = useState('')
  const [quickPayCategoryId, setQuickPayCategoryId] = useState('')

  // Takip Şeridi Filtresi & Görünüm Düzeni: 'list' (Varsayılan Yoğun Liste) | 'grid' (Kart)
  const [trackerFilter, setTrackerFilter] = useState<'all' | 'pending' | 'paid' | 'past_unpaid'>('all')
  const [trackerLayout, setTrackerLayout] = useState<'list' | 'grid'>('list')

  // Normal Form State
  const [txDate, setTxDate] = useState(todayISO)
  const [txCategoryId, setTxCategoryId] = useState('')
  const [txCompanyId, setTxCompanyId] = useState('')
  const [txDesc, setTxDesc] = useState('')
  const [txAmount, setTxAmount] = useState('')
  const [txCurrency, setTxCurrency] = useState<'TRY' | 'USD' | 'EUR'>('TRY')
  const [txExchangeRate, setTxExchangeRate] = useState('1')
  const [paymentSource, setPaymentSource] = useState('')

  // Gider Düzenleme Modalı State
  const [isEditExpModalOpen, setIsEditExpModalOpen] = useState(false)
  const [editingExpense, setEditingExpense] = useState<ExpenseTransaction | null>(null)
  const [editTxDate, setEditTxDate] = useState(todayISO)
  const [editTxCategoryId, setEditTxCategoryId] = useState('')
  const [editTxCompanyId, setEditTxCompanyId] = useState('')
  const [editTxDesc, setEditTxDesc] = useState('')
  const [editTxAmount, setEditTxAmount] = useState('')
  const [editTxCurrency, setEditTxCurrency] = useState<'TRY' | 'USD' | 'EUR'>('TRY')
  const [editTxExchangeRate, setEditTxExchangeRate] = useState('1')
  const [editPaymentSource, setEditPaymentSource] = useState('')
  const [isEditSubmitting, setIsEditSubmitting] = useState(false)

  // Özel Onay Modalı State'i
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean; title: string; message: string; confirmText: string; cancelText: string; isDanger: boolean; onConfirm: () => void;
  }>({ isOpen: false, title: '', message: '', confirmText: '', cancelText: '', isDanger: false, onConfirm: () => {} })

  useEffect(() => { 
    fetchExchangeRates()
    fetchCategories()
    fetchCompanies()
    fetchPaymentSources()
    fetchCardTransactions()
    fetchExpenses() 
  }, [isRestricted, profile?.allowed_companies])

  useEffect(() => {
    if (txCurrency === 'USD') setTxExchangeRate(rates.USD.toString())
    else if (txCurrency === 'EUR') setTxExchangeRate(rates.EUR.toString())
    else setTxExchangeRate('1')
  }, [txCurrency, rates])

  useEffect(() => {
    if (quickPayCurrency === 'USD') setQuickPayExchangeRate(rates.USD.toString())
    else if (quickPayCurrency === 'EUR') setQuickPayExchangeRate(rates.EUR.toString())
    else setQuickPayExchangeRate('1')
  }, [quickPayCurrency, rates])

  async function fetchExchangeRates() {
    try {
      const res = await fetch('https://open.er-api.com/v6/latest/USD', { cache: 'no-store' })
      const data = await res.json()
      if (data && data.rates) setRates({ USD: Number(data.rates.TRY.toFixed(4)), EUR: Number((data.rates.TRY / data.rates.EUR).toFixed(4)) })
    } catch (err) { console.error(err) }
  }

  async function fetchCategories() {
    const { data } = await supabase.from('expense_categories').select('*').order('name', { ascending: true })
    if (!data) {
      setCategories([])
      setRecurringTemplates([])
      return
    }

    let parsedCats: Category[] = []
    let parsedTmpls: RecurringTemplate[] = []

    for (const item of data) {
      const res = parseCategoryRow(item.id, item.name)
      if (res.template) {
        parsedTmpls.push({ ...res.template, created_at: item.created_at })
      } else if (res.category) {
        parsedCats.push(res.category)
      }
    }

    if (isRestricted) {
      // 1. Sabit Gider Şablonları / Masraflar: Sadece izinli ticari şirkete ait şablonlar
      parsedTmpls = parsedTmpls.filter(t => t.company_id && profile?.allowed_companies?.includes(t.company_id))

      // 2. Kategori İzolasyonu: Sadece izinli şirkete ait veya ortak kategoriler
      parsedCats = parsedCats.filter(cat => {
        if (cat.company_id) {
          return profile?.allowed_companies?.includes(cat.company_id)
        }
        return true
      })
    }

    setCategories(parsedCats)
    setRecurringTemplates(parsedTmpls)
  }

  async function fetchCompanies() {
    const { data } = await supabase.from('companies').select('*').order('name', { ascending: true })
    let comps = data || []
    if (isRestricted) {
      // Kısıtlı kullanıcılar sadece kendilerine tanımlı ticari şirketleri görebilir, şahsi ev merkezlerini göremez
      comps = comps.filter(c => !c.is_personal && profile?.allowed_companies?.includes(c.id))
    }
    setCompanies(comps)

    // Kısıtlı kullanıcıda varsayılan şirketi hemen kilitle
    if (isRestricted && profile?.allowed_companies && profile.allowed_companies.length > 0) {
      const defaultCompId = profile.allowed_companies[0]
      setSelectedCompanyFilter(defaultCompId)
      setTxCompanyId(defaultCompId)
      setQuickPayCompanyId(defaultCompId)
      setTmplCompanyId(defaultCompId)
    }
  }

  async function fetchPaymentSources() {
    const { data: bData } = await supabase.from('bank_accounts').select('id, bank_name, account_name, balance, currency, company_id')
    const { data: cData } = await supabase.from('cash_registers').select('id, name, balance, currency, company_id')
    const { data: cdData } = await supabase.from('credit_cards').select('id, name, current_debt, company_id')

    let bList = bData || []
    let cList = cData || []
    let cdList = cdData || []

    setAllCards(cdList)

    if (isRestricted) {
      // Sadece izinli şirkete ait hesaplar, kasalar ve kartlar
      bList = bList.filter(b => b.company_id && profile?.allowed_companies?.includes(b.company_id))
      cList = cList.filter(c => c.company_id && profile?.allowed_companies?.includes(c.company_id))
      cdList = cdList.filter(cd => cd.company_id && profile?.allowed_companies?.includes(cd.company_id))
    }

    setBanks(bList)
    setCashes(cList)
    setCards(cdList)
  }

  async function fetchCardTransactions() {
    const { data } = await fetchAllRows((from, to) => supabase.from('card_transactions').select('id, card_id, amount, tx_type, tx_date, description').order('id').range(from, to))
    setCardTxs(data || [])

    const { data: settleBankData } = await supabase.from('bank_transactions').select('transfer_id').ilike('transfer_id', 'EXP-SETTLE-%')
    const { data: settleCashData } = await supabase.from('cash_transactions').select('transfer_id').ilike('transfer_id', 'EXP-SETTLE-%')
    const sKeys = new Set<string>()
    settleBankData?.forEach(b => { if (b.transfer_id) sKeys.add(b.transfer_id) })
    settleCashData?.forEach(c => { if (c.transfer_id) sKeys.add(c.transfer_id) })
    setSettledTransferKeys(sKeys)
  }

  async function fetchExpenses() {
    const { data } = await fetchAllRows((from, to) => supabase.from('expense_transactions')
      .select('*, category:expense_categories(name), company:companies(name, is_personal)')
      .order('tx_date', { ascending: false })
      .order('created_at', { ascending: false }).order('id').range(from, to))
    
    let exps = data || []
    if (isRestricted) {
      // Sadece izinli şirkete ait genel giderler
      exps = exps.filter(e => e.company_id && profile?.allowed_companies?.includes(e.company_id))
    }
    setExpenses(exps)
  }

  // =========================================================================================
  // --- MERKEZE GÖRE ÖDEME KAYNAĞI FİLTRELEME YARDIMCILARI ---
  // =========================================================================================
  const getFilteredPaymentSources = (targetCompId?: string | null) => {
    if (!targetCompId) {
      return { filteredCards: cards, filteredBanks: banks, filteredCashes: cashes }
    }
    const filteredCards = isRestricted
      ? cards.filter(c => !c.company_id || c.company_id === targetCompId)
      : [...cards].sort((a, b) => {
          const aMatch = a.company_id === targetCompId ? 0 : 1
          const bMatch = b.company_id === targetCompId ? 0 : 1
          return aMatch - bMatch
        })
    const filteredBanks = banks.filter(b => !b.company_id || b.company_id === targetCompId)
    const filteredCashes = cashes.filter(c => !c.company_id || c.company_id === targetCompId)
    return { filteredCards, filteredBanks, filteredCashes }
  }

  // Normal Form İçin Filtrelenmiş Kaynaklar
  const { filteredCards: formCards, filteredBanks: formBanks, filteredCashes: formCashes } = useMemo(() => {
    return getFilteredPaymentSources(txCompanyId)
  }, [txCompanyId, cards, banks, cashes, isRestricted])

  // Gider Düzenleme Modalı İçin Filtrelenmiş Kaynaklar
  const { filteredCards: editCards, filteredBanks: editBanks, filteredCashes: editCashes } = useMemo(() => {
    return getFilteredPaymentSources(editTxCompanyId)
  }, [editTxCompanyId, cards, banks, cashes, isRestricted])

  // Hızlı Öde İçin Filtrelenmiş Kaynaklar
  const { filteredCards: qpCards, filteredBanks: qpBanks, filteredCashes: qpCashes } = useMemo(() => {
    return getFilteredPaymentSources(quickPayCompanyId)
  }, [quickPayCompanyId, cards, banks, cashes, isRestricted])

  // Şablon Modalı İçin Filtrelenmiş Kaynaklar
  const { filteredCards: tmplCards, filteredBanks: tmplBanks, filteredCashes: tmplCashes } = useMemo(() => {
    return getFilteredPaymentSources(tmplCompanyId)
  }, [tmplCompanyId, cards, banks, cashes, isRestricted])

  // =========================================================================================
  // --- MUTLAK HESAPLAMA MOTORLARI (ABSOLUTE LEDGER RECALCULATORS) ---
  // =========================================================================================
  async function recalculateAbsoluteBankBalance(bankId: string) {
    const { data: txs } = await supabase.from('bank_transactions').select('amount, tx_type, status').eq('bank_account_id', bankId)
    let absoluteBal = 0
    txs?.forEach(t => { 
      if (t.status !== 'pending') absoluteBal += t.tx_type === 'in' ? Number(t.amount) : -Number(t.amount) 
    })
    await supabase.from('bank_accounts').update({ balance: absoluteBal }).eq('id', bankId)
  }

  async function recalculateAbsoluteCashBalance(cashId: string) {
    const { data: txs } = await supabase.from('cash_transactions').select('amount, tx_type').eq('cash_register_id', cashId)
    let absoluteBal = 0
    txs?.forEach(t => { absoluteBal += t.tx_type === 'in' ? Number(t.amount) : -Number(t.amount) })
    await supabase.from('cash_registers').update({ balance: absoluteBal }).eq('id', cashId)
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

  // Ödeme kaynağı hareket ve bakiye senkronizasyonu (Kredi Kartı dahil)
  async function modifyPaymentSourceBalance(
    sourceType: string, 
    sourceId: string, 
    amount: number, 
    txCurr: string, 
    customRate: number, 
    action: 'payment' | 'reverse', 
    relatedTxId: string, 
    dateStr: string, 
    expDesc: string, 
    compName: string, 
    compId: string | null
  ) {
    let table = ''; let txTable = ''; let txIdField = ''
    if (sourceType === 'cash') { table = 'cash_registers'; txTable = 'cash_transactions'; txIdField = 'cash_register_id' }
    else if (sourceType === 'bank') { table = 'bank_accounts'; txTable = 'bank_transactions'; txIdField = 'bank_account_id' }
    else if (sourceType === 'card') { table = 'credit_cards'; txTable = 'card_transactions'; txIdField = 'card_id' }
    else return

    let accCurr = 'TRY'
    if (sourceType !== 'card') {
      const { data } = await supabase.from(table).select('currency').eq('id', sourceId).single()
      if (!data) return
      accCurr = data.currency || 'TRY'
    }

    let convertedAmount = amount
    if (txCurr !== accCurr) {
      let amountInTry = txCurr === 'TRY' ? amount : amount * customRate
      if (accCurr === 'TRY') convertedAmount = amountInTry
      else if (accCurr === 'USD') convertedAmount = amountInTry / rates.USD
      else if (accCurr === 'EUR') convertedAmount = amountInTry / rates.EUR
    }

    if (txTable && relatedTxId) {
      if (action === 'payment') {
        if (sourceType === 'card') {
          const cardPayload = {
            card_id: sourceId,
            company_id: compId,
            tx_date: dateStr,
            description: `Gider Ödemesi [${compName || 'Ortak İşlem'}] - ${expDesc} [EXP-${relatedTxId}]`,
            amount: convertedAmount,
            tx_type: 'expense'
          }
          await supabase.from('card_transactions').insert([cardPayload])
        } else {
          const payload: any = {
            [txIdField]: sourceId,
            company_id: compId,
            tx_date: dateStr,
            description: `Gider Ödemesi [${compName || 'Ortak İşlem'}] - ${expDesc}`,
            amount: convertedAmount,
            currency: accCurr,
            exchange_rate: 1,
            is_transfer: false,
            transfer_id: `EXP-${relatedTxId}`,
            tx_type: 'out'
          }
          if (sourceType === 'bank') payload.status = 'completed'
          await supabase.from(txTable).insert([payload])
        }
      } else if (action === 'reverse') {
        if (sourceType === 'card') {
          await supabase.from('card_transactions').delete().like('description', `%[EXP-${relatedTxId}]%`)
        } else {
          await supabase.from(txTable).delete().eq('transfer_id', `EXP-${relatedTxId}`)
        }
      }
    }

    // İlgili modülün mutlak hesabını tetikleyelim
    if (sourceType === 'cash') await recalculateAbsoluteCashBalance(sourceId)
    if (sourceType === 'bank') await recalculateAbsoluteBankBalance(sourceId)
    if (sourceType === 'card') await recalculateAbsoluteCardDebt(sourceId)
  }

  // =========================================================================================
  // --- KATEGORİ YÖNETİMİ ---
  // =========================================================================================
  function openAddCategoryModal() {
    setEditingCatId(null)
    setNewCatName('')
    setNewCatType('fixed')
    setNewCatCompanyId(isRestricted && profile?.allowed_companies?.[0] ? profile.allowed_companies[0] : '')
    setIsCatModalOpen(true)
  }

  function openEditCategoryModal(cat: Category) {
    setEditingCatId(cat.id)
    setNewCatName(cat.name)
    setNewCatType(cat.type)
    setNewCatCompanyId(cat.company_id || (isRestricted && profile?.allowed_companies?.[0] ? profile.allowed_companies[0] : ''))
    setIsCatModalOpen(true)
  }

  async function handleSaveCategory(e: React.FormEvent) {
    e.preventDefault()
    if (!newCatName.trim()) return

    const compIdToUse = isRestricted && profile?.allowed_companies?.[0] ? profile.allowed_companies[0] : (newCatCompanyId || '')
    const compPrefix = compIdToUse ? `${compIdToUse}::` : ''
    const rawName = `${newCatType}::${compPrefix}${newCatName.trim()}`
    try {
      if (editingCatId) {
        const oldCat = categories.find(c => c.id === editingCatId)
        const payload = { name: rawName }
        await supabase.from('expense_categories').update(payload).eq('id', editingCatId)
        
        await logActivity('expense_category', 'UPDATE', `Gider kategorisi güncellendi: ${newCatName.trim()} (${newCatType === 'fixed' ? 'Sabit' : 'Değişken'})`, editingCatId, 0, '', oldCat, payload, compIdToUse || null)
        toast.success('Kategori başarıyla güncellendi.')
      } else {
        const payload = { name: rawName }
        const { data, error } = await supabase.from('expense_categories').insert([payload]).select().single()
        if (error) throw error
        
        await logActivity('expense_category', 'INSERT', `Yeni gider kategorisi oluşturuldu: ${newCatName.trim()} (${newCatType === 'fixed' ? 'Sabit' : 'Değişken'})`, data.id, 0, '', null, data, compIdToUse || null)
        toast.success('Yeni kategori oluşturuldu.')
      }
      setIsCatModalOpen(false)
      setNewCatName('')
      setNewCatCompanyId('')
      setEditingCatId(null)
      fetchCategories()
    } catch (err: any) { 
      toast.error("Kategori kaydedilemedi: " + err.message) 
    }
  }

  function handleDeleteCategory(id: string) {
    const catToDelete = categories.find(c => c.id === id)
    setConfirmDialog({
      isOpen: true,
      title: 'Kategoriyi Sil',
      message: `"${catToDelete?.name}" kategorisini silmek istediğinize emin misiniz? Bu kategoriye bağlı geçmiş giderler varsa silme işlemi engellenecektir.`,
      confirmText: 'Evet, Sil',
      cancelText: 'Vazgeç',
      isDanger: true,
      onConfirm: async () => {
        setConfirmDialog(prev => ({ ...prev, isOpen: false }))
        try { 
          const { error } = await supabase.from('expense_categories').delete().eq('id', id)
          if (error) throw error
          
          await logActivity('expense_category', 'DELETE', `Gider kategorisi silindi: ${catToDelete?.name}`, id, 0, '', catToDelete, null, null)
          toast.success('Kategori başarıyla silindi.')
          fetchCategories() 
        } catch(err:any) { 
          toast.error("Silinemedi! Bu kategoriye ait kayıtlı giderler veya şablonlar bulunuyor.") 
        }
      }
    })
  }

  // =========================================================================================
  // --- SABİT GİDER ŞABLONLARI YÖNETİMİ ---
  // =========================================================================================
  function openAddTemplateModal() {
    setEditingTemplateId(null)
    setTmplTitle('')
    const initCompId = companies[0]?.id || ''
    setTmplCompanyId(initCompId)
    setTmplCategoryId(categories[0]?.id || '')
    setTmplAmount('')
    setTmplCurrency('TRY')
    setTmplDueDay('1')
    setTmplSourceType('card')
    const { filteredCards: initCards } = getFilteredPaymentSources(initCompId)
    setTmplSourceId(initCards[0]?.id || '')
    setTmplNote('')
    setTmplStartMonth('')
    setTmplSkippedMonths([])
    setIsTemplateModalOpen(true)
  }

  function openEditTemplateModal(tmpl: RecurringTemplate) {
    setEditingTemplateId(tmpl.id)
    setTmplTitle(tmpl.title)
    setTmplCompanyId(tmpl.company_id || '')
    setTmplCategoryId(tmpl.category_id || '')
    setTmplAmount(tmpl.amount ? tmpl.amount.toString() : '')
    setTmplCurrency(tmpl.currency || 'TRY')
    setTmplDueDay(tmpl.due_day !== undefined && tmpl.due_day !== null ? tmpl.due_day.toString() : '1')
    setTmplSourceType(tmpl.default_source_type || 'card')
    setTmplSourceId(tmpl.default_source_id || '')
    setTmplNote(tmpl.note || '')
    setTmplStartMonth(tmpl.start_month || '')
    setTmplSkippedMonths(tmpl.skipped_months || [])
    setIsTemplateModalOpen(true)
  }

  async function handleSaveTemplate(e: React.FormEvent) {
    e.preventDefault()
    if (!tmplTitle.trim() || !tmplCompanyId) {
      return toast.error("Lütfen şablon başlığını ve ait olduğu merkezi seçin.")
    }

    const amountNum = parseFloat(tmplAmount) || 0
    const parsedDue = parseInt(tmplDueDay, 10)
    const dueDayNum = parsedDue === 0 ? 0 : Math.min(31, Math.max(1, isNaN(parsedDue) ? 1 : parsedDue))

    const tmplObj = {
      title: tmplTitle.trim(),
      company_id: tmplCompanyId,
      category_id: tmplCategoryId || null,
      amount: amountNum,
      currency: tmplCurrency,
      due_day: dueDayNum,
      default_source_type: tmplSourceType || null,
      default_source_id: tmplSourceId || null,
      note: tmplNote.trim(),
      start_month: tmplStartMonth ? tmplStartMonth : null,
      skipped_months: tmplSkippedMonths
    }

    const rawName = `REC_TEMPLATE::${JSON.stringify(tmplObj)}`

    try {
      if (editingTemplateId) {
        await supabase.from('expense_categories').update({ name: rawName }).eq('id', editingTemplateId)
        await logActivity('expense_category', 'UPDATE', `Sabit gider şablonu güncellendi: ${tmplObj.title}`, editingTemplateId, amountNum, tmplCurrency, null, tmplObj, tmplCompanyId)
        toast.success('Sabit gider şablonu güncellendi.')
      } else {
        const { data, error } = await supabase.from('expense_categories').insert([{ name: rawName }]).select().single()
        if (error) throw error
        await logActivity('expense_category', 'INSERT', `Yeni sabit gider şablonu oluşturuldu: ${tmplObj.title}`, data.id, amountNum, tmplCurrency, null, tmplObj, tmplCompanyId)
        toast.success('Yeni sabit gider şablonu kaydedildi.')
      }
      setIsTemplateModalOpen(false)
      fetchCategories()
    } catch (err: any) {
      toast.error("Şablon kaydedilemedi: " + err.message)
    }
  }

  function handleDeleteTemplate(id: string) {
    const tmplToDelete = recurringTemplates.find(t => t.id === id)
    setConfirmDialog({
      isOpen: true,
      title: 'Sabit Gider Şablonunu Sil',
      message: `"${tmplToDelete?.title}" şablonunu silmek istediğinize emin misiniz? (Daha önce kaydedilmiş geçmiş gider kayıtlarınız etkilenmez.)`,
      confirmText: 'Evet, Şablonu Sil',
      cancelText: 'Vazgeç',
      isDanger: true,
      onConfirm: async () => {
        setConfirmDialog(prev => ({ ...prev, isOpen: false }))
        try {
          const { error } = await supabase.from('expense_categories').delete().eq('id', id)
          if (error) throw error
          await logActivity('expense_category', 'DELETE', `Sabit gider şablonu silindi: ${tmplToDelete?.title}`, id, 0, '', tmplToDelete, null, tmplToDelete?.company_id || null)
          toast.success('Şablon başarıyla silindi.')
          fetchCategories()
        } catch (err: any) {
          toast.error("Silme hatası: " + err.message)
        }
      }
    })
  }

  function handleDismissOccurrence(tmpl: RecurringTemplate, monthKey: string, monthLabel: string) {
    setConfirmDialog({
      isOpen: true,
      title: 'Bu Ayki Tekrarı Sil (0 TL Fatura)',
      message: `"${tmpl.title}" giderinin ${monthLabel} dönemine ait tekrarını silmek istediğinize emin misiniz?\n\n(Bu işlem yalnızca ${monthLabel} dönemini takipten kaldırır; şablonun genel tanımı ve diğer aylardaki tekrarları korunur.)`,
      confirmText: 'Evet, Bu Tekrarı Sil',
      cancelText: 'Vazgeç',
      isDanger: true,
      onConfirm: async () => {
        setConfirmDialog(prev => ({ ...prev, isOpen: false }))
        try {
          const { data: catData, error: catFetchErr } = await supabase
            .from('expense_categories')
            .select('name')
            .eq('id', tmpl.id)
            .single()

          if (catFetchErr || !catData) throw new Error('Şablon kaydı bulunamadı')

          let tmplObj: any = {}
          if (catData.name.startsWith('REC_TEMPLATE::')) {
            tmplObj = JSON.parse(catData.name.slice('REC_TEMPLATE::'.length))
          } else {
            throw new Error('Geçersiz şablon verisi')
          }

          const existingSkipped: string[] = Array.isArray(tmplObj.skipped_months) ? tmplObj.skipped_months : []
          if (!existingSkipped.includes(monthKey)) {
            existingSkipped.push(monthKey)
          }
          tmplObj.skipped_months = existingSkipped

          const newRawName = `REC_TEMPLATE::${JSON.stringify(tmplObj)}`
          const { error: updErr } = await supabase
            .from('expense_categories')
            .update({ name: newRawName })
            .eq('id', tmpl.id)

          if (updErr) throw updErr

          await logActivity(
            'expense_category',
            'UPDATE',
            `Sabit gider tekrarı silindi (${monthLabel} - 0 TL Fatura): ${tmpl.title}`,
            tmpl.id,
            0,
            tmpl.currency,
            null,
            { skipped_month: monthKey },
            tmpl.company_id || null
          )

          toast.success(`"${tmpl.title}" için ${monthLabel} tekrarı silindi.`)
          fetchCategories()
        } catch (err: any) {
          toast.error('İşlem başarısız: ' + err.message)
        }
      }
    })
  }

  // =========================================================================================
  // --- HIZLI ÖDE (QUICK PAY) İŞLEMLERİ (KREDİ KARTI SEÇENEKLİ) ---
  // =========================================================================================
  const currentMonthDate = useMemo(() => new Date(), [])
  const currentYearMonth = `${currentMonthDate.getFullYear()}-${String(currentMonthDate.getMonth() + 1).padStart(2, '0')}`
  const currentMonthName = currentMonthDate.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })
  const currentDay = currentMonthDate.getDate()
  const lastDayOfCurrentMonth = new Date(currentMonthDate.getFullYear(), currentMonthDate.getMonth() + 1, 0).getDate()

  function getEffectiveDueDay(dueDay: number, date: Date = currentMonthDate): number {
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
    if (dueDay === 0 || !dueDay || dueDay > 31) {
      return lastDay
    }
    return Math.min(dueDay, lastDay)
  }

  function openQuickPayModal(tmpl: RecurringTemplate, targetMonthKey?: string, targetMonthLabel?: string) {
    setQuickPayTemplate(tmpl)
    setQuickPayDate(todayISO)
    setQuickPayAmount(tmpl.amount > 0 ? tmpl.amount.toString() : '')
    setQuickPayCurrency(tmpl.currency)
    if (tmpl.currency === 'USD') setQuickPayExchangeRate(rates.USD.toString())
    else if (tmpl.currency === 'EUR') setQuickPayExchangeRate(rates.EUR.toString())
    else setQuickPayExchangeRate('1')

    setQuickPayCompanyId(tmpl.company_id)
    setQuickPayCategoryId(tmpl.category_id || (categories[0]?.id || ''))
    setQuickPayDesc(`${tmpl.title} - ${targetMonthLabel || currentMonthName}`)

    // Kullanıcının özellikle belirttiği Kredi Kartı veya varsayılan kaynak kontrolü
    const prefType = tmpl.default_source_type || 'card'
    setQuickPaySourceType(prefType)

    const { filteredCards: targetCards, filteredBanks: targetBanks, filteredCashes: targetCashes } = getFilteredPaymentSources(tmpl.company_id)
    if (tmpl.default_source_id) {
      setQuickPaySourceId(tmpl.default_source_id)
    } else {
      if (prefType === 'card' && targetCards.length > 0) setQuickPaySourceId(targetCards[0].id)
      else if (prefType === 'bank' && targetBanks.length > 0) setQuickPaySourceId(targetBanks[0].id)
      else if (prefType === 'cash' && targetCashes.length > 0) setQuickPaySourceId(targetCashes[0].id)
      else setQuickPaySourceId('')
    }

    setIsQuickPayModalOpen(true)
  }

  function handleSwitchQuickPayCurrency(targetCurr: 'TRY' | 'USD' | 'EUR') {
    if (targetCurr === quickPayCurrency) return
    const tmplCurr = quickPayTemplate?.currency || 'TRY'
    const tmplAmt = quickPayTemplate?.amount || 0
    const currentRate = parseFloat(quickPayExchangeRate) || (tmplCurr === 'EUR' ? rates.EUR : rates.USD) || 1
    const currentAmt = parseFloat(quickPayAmount) || 0

    if (targetCurr === 'TRY') {
      // Dövizden TRY'ye geçiş: Tutar = şablon döviz tutarı * kur
      const baseAmt = tmplAmt > 0 ? tmplAmt : currentAmt
      const tryAmt = baseAmt > 0 ? (baseAmt * currentRate).toFixed(2) : ''
      setQuickPayCurrency('TRY')
      setQuickPayAmount(tryAmt)
      if (quickPayTemplate && !quickPayDesc.includes(quickPayTemplate.currency)) {
        setQuickPayDesc(prev => `${prev} (${quickPayTemplate.amount} ${quickPayTemplate.currency} karşılığı)`)
      }
    } else {
      // TRY'den dövize geçiş: Orijinal şablon tutarına veya TRY / kur'a dön
      const origAmt = tmplAmt > 0 ? tmplAmt.toString() : (currentAmt > 0 ? (currentAmt / currentRate).toFixed(2) : '')
      const newRate = targetCurr === 'EUR' ? rates.EUR.toString() : rates.USD.toString()
      setQuickPayCurrency(targetCurr)
      setQuickPayAmount(origAmt)
      setQuickPayExchangeRate(newRate)
      if (quickPayTemplate) {
        setQuickPayDesc(prev => prev.replace(` (${quickPayTemplate.amount} ${quickPayTemplate.currency} karşılığı)`, ''))
      }
    }
  }

  function handleQuickPayRateChange(newRateStr: string) {
    setQuickPayExchangeRate(newRateStr)
    const newRate = parseFloat(newRateStr)
    if (!newRate || isNaN(newRate) || !quickPayTemplate || quickPayTemplate.currency === 'TRY') return
    if (quickPayCurrency === 'TRY' && quickPayTemplate.amount > 0) {
      setQuickPayAmount((quickPayTemplate.amount * newRate).toFixed(2))
    }
  }

  function handleQuickPayAmountChange(newAmtStr: string) {
    setQuickPayAmount(newAmtStr)
    const newAmt = parseFloat(newAmtStr)
    if (!newAmt || isNaN(newAmt) || !quickPayTemplate || quickPayTemplate.currency === 'TRY') return
    if (quickPayCurrency === 'TRY' && quickPayTemplate.amount > 0) {
      setQuickPayExchangeRate((newAmt / quickPayTemplate.amount).toFixed(4))
    }
  }

  async function handleExecuteQuickPay(e: React.FormEvent) {
    e.preventDefault()
    const amountNum = parseFloat(quickPayAmount)
    const rateNum = quickPayCurrency === 'TRY' ? 1 : (parseFloat(quickPayExchangeRate) || 1)

    if (!amountNum || !quickPayCompanyId || !quickPaySourceId || !quickPaySourceType) {
      return toast.error("Lütfen tutar, merkez ve ödeme kaynağını eksiksiz seçin.")
    }

    try {
      const trfId = `EXP-REC-${quickPayTemplate?.id || Date.now()}-${Date.now()}`
      const compName = companies.find(c => c.id === quickPayCompanyId)?.name || ''
      const finalCompId = quickPayCompanyId === 'common' ? null : quickPayCompanyId

      const payload = {
        category_id: quickPayCategoryId || null,
        company_id: finalCompId,
        tx_date: quickPayDate,
        description: quickPayDesc.trim() || `${quickPayTemplate?.title || 'Sabit Gider'} - ${currentMonthName}`,
        amount: amountNum,
        currency: quickPayCurrency,
        exchange_rate: rateNum,
        payment_source_type: quickPaySourceType,
        payment_source_id: quickPaySourceId,
        transfer_id: trfId
      }

      const { data: newTxData, error: txErr } = await supabase.from('expense_transactions').insert([payload]).select().single()
      if (txErr) throw txErr

      const newTxId = newTxData?.id

      if (quickPaySourceType && quickPaySourceId && newTxId) {
        await modifyPaymentSourceBalance(
          quickPaySourceType,
          quickPaySourceId,
          amountNum,
          quickPayCurrency,
          rateNum,
          'payment',
          newTxId,
          quickPayDate,
          payload.description,
          compName,
          finalCompId
        )
      }

      const sourceName = getPaymentSourceName(quickPaySourceType, quickPaySourceId)
      await logActivity(
        'expense',
        'INSERT',
        `Sabit Gider Hızlı Ödendi: ${payload.description} (${sourceName})`,
        newTxId,
        amountNum,
        quickPayCurrency,
        null,
        newTxData,
        finalCompId
      )

      toast.success(`${quickPayTemplate?.title || 'Sabit Gider'} ödendi olarak kaydedildi! (${sourceName})`)
      setIsQuickPayModalOpen(false)
      fetchExpenses()
      fetchPaymentSources()
    } catch (err: any) {
      toast.error('Hızlı Ödeme Hatası: ' + err.message)
    }
  }

  // =========================================================================================
  // --- MANUEL GİDER EKLEME / SİLME ---
  // =========================================================================================
  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault()
    const amountNum = parseFloat(txAmount)
    const rateNum = txCurrency === 'TRY' ? 1 : (parseFloat(txExchangeRate) || 1)
    if (!amountNum || !txCategoryId || !txCompanyId || !paymentSource) {
      return toast.error("Lütfen Tutar, Şirket/Ev, Kategori ve Ödeme Kaynağını eksiksiz girin.")
    }

    try {
      const parts = paymentSource.split('|')
      const pType = parts[0]
      const pId = parts[1]
      const trfId = `EXP-${Date.now()}`
      const compName = companies.find(c => c.id === txCompanyId)?.name || ''
      const finalCompId = txCompanyId === 'common' ? null : txCompanyId

      const payload = {
        category_id: txCategoryId,
        company_id: finalCompId,
        tx_date: txDate,
        description: txDesc,
        amount: amountNum,
        currency: txCurrency,
        exchange_rate: rateNum,
        payment_source_type: pType,
        payment_source_id: pId,
        transfer_id: trfId
      }

      const { data: newTxData, error: txErr } = await supabase.from('expense_transactions').insert([payload]).select().single()
      if (txErr) throw txErr

      const newTxId = newTxData?.id

      if (pType && pId && newTxId) {
        await modifyPaymentSourceBalance(pType, pId, amountNum, txCurrency, rateNum, 'payment', newTxId, txDate, txDesc, compName, finalCompId)
      }

      // LOG KAYDI
      await logActivity('expense', 'INSERT', `Yeni Gider İşlendi: ${txDesc}`, newTxId, amountNum, txCurrency, null, newTxData, finalCompId)

      toast.success('Gider başarıyla kaydedildi ve tutar hesaptan düşüldü.')
      setTxDesc('')
      setTxAmount('')
      fetchExpenses()
      fetchPaymentSources()
      fetchCardTransactions()
    } catch (err: any) { 
      toast.error('Kayıt Hatası: ' + err.message) 
    }
  }

  function openEditExpenseModal(tx: ExpenseTransaction) {
    setEditingExpense(tx)
    setEditTxDate(tx.tx_date || todayISO)
    setEditTxCompanyId(tx.company_id || '')
    setEditTxCategoryId(tx.category_id || '')
    setEditTxDesc(tx.description || '')
    setEditTxAmount(tx.amount ? tx.amount.toString() : '')
    setEditTxCurrency((tx.currency as 'TRY' | 'USD' | 'EUR') || 'TRY')
    setEditTxExchangeRate((tx.exchange_rate || 1).toString())
    setEditPaymentSource(tx.payment_source_type && tx.payment_source_id ? `${tx.payment_source_type}|${tx.payment_source_id}` : '')
    setIsEditExpModalOpen(true)
  }

  async function handleUpdateExpense(e: React.FormEvent) {
    e.preventDefault()
    if (!editingExpense) return

    const amountNum = parseFloat(editTxAmount)
    const rateNum = editTxCurrency === 'TRY' ? 1 : (parseFloat(editTxExchangeRate) || 1)
    if (!amountNum || !editTxCategoryId || !editTxCompanyId || !editPaymentSource) {
      return toast.error('Lütfen Tutar, Merkez, Kategori ve Ödeme Kaynağını eksiksiz girin.')
    }

    setIsEditSubmitting(true)
    try {
      const parts = editPaymentSource.split('|')
      const newType = parts[0]
      const newId = parts[1]
      const finalCompId = editTxCompanyId === 'common' ? null : editTxCompanyId
      const newCompName = companies.find(c => c.id === editTxCompanyId)?.name || ''
      const oldCompName = editingExpense.company?.name || companies.find(c => c.id === editingExpense.company_id)?.name || ''

      // 1. Eski ödeme kaynağındaki hareketi geri al ve bakiyesini güncelle
      if (editingExpense.payment_source_type && editingExpense.payment_source_id) {
        await modifyPaymentSourceBalance(
          editingExpense.payment_source_type,
          editingExpense.payment_source_id,
          editingExpense.amount,
          editingExpense.currency || 'TRY',
          editingExpense.exchange_rate || 1,
          'reverse',
          editingExpense.id,
          editingExpense.tx_date,
          editingExpense.description,
          oldCompName,
          editingExpense.company_id || null
        )
      }

      // 2. Gider kaydını güncelle
      const updatePayload = {
        category_id: editTxCategoryId,
        company_id: finalCompId,
        tx_date: editTxDate,
        description: editTxDesc.trim(),
        amount: amountNum,
        currency: editTxCurrency,
        exchange_rate: rateNum,
        payment_source_type: newType,
        payment_source_id: newId
      }

      const { data: updatedTx, error: updErr } = await supabase
        .from('expense_transactions')
        .update(updatePayload)
        .eq('id', editingExpense.id)
        .select()
        .single()

      if (updErr) throw updErr

      // 3. Yeni ödeme kaynağına hareketi işle ve bakiyesini güncelle
      if (newType && newId) {
        await modifyPaymentSourceBalance(
          newType,
          newId,
          amountNum,
          editTxCurrency,
          rateNum,
          'payment',
          editingExpense.id,
          editTxDate,
          editTxDesc.trim(),
          newCompName,
          finalCompId
        )
      }

      // 4. Mağaza Z-raporundaki kopyayı (varsa) eşitle; başarısızlık gider güncellemesini geri almaz
      try {
        await syncPosExpenseCopy(editingExpense, { ...editingExpense, ...updatePayload, transfer_id: updatedTx?.transfer_id ?? editingExpense.transfer_id })
      } catch (syncErr) {
        console.error('Mağaza gider kopyası eşitlenemedi:', syncErr)
        toast.error('Gider güncellendi ancak Mağaza ekranındaki kaydı eşitlenemedi. Mağaza sayfası açılışta güncel tutarı yine gösterir.')
      }

      const oldSourceLabel = getPaymentSourceName(editingExpense.payment_source_type, editingExpense.payment_source_id)
      const newSourceLabel = getPaymentSourceName(newType, newId)

      await logActivity(
        'expense',
        'UPDATE',
        `Gider Güncellendi: ${editTxDesc.trim()} (${oldSourceLabel} -> ${newSourceLabel})`,
        editingExpense.id,
        amountNum,
        editTxCurrency,
        editingExpense,
        updatedTx,
        finalCompId
      )

      toast.success(`Gider güncellendi! (${oldSourceLabel} ➔ ${newSourceLabel})`)
      setIsEditExpModalOpen(false)
      setEditingExpense(null)
      fetchExpenses()
      fetchPaymentSources()
      fetchCardTransactions()
    } catch (err: any) {
      toast.error('Güncelleme Hatası: ' + err.message)
    } finally {
      setIsEditSubmitting(false)
    }
  }

  function handleDeleteExpense(txId: string) {
    setConfirmDialog({
      isOpen: true,
      title: 'Gideri Sil',
      message: 'Bu gideri silmek ve harcanan tutarı ilgili hesaba geri iade etmek istediğinize emin misiniz?',
      confirmText: 'Evet, Sil ve İade Et',
      cancelText: 'Vazgeç',
      isDanger: true,
      onConfirm: async () => {
        setConfirmDialog(prev => ({ ...prev, isOpen: false }))
        try {
          const oldTx = expenses.find(t => t.id === txId)
          if (!oldTx) return
          const oldRate = oldTx.exchange_rate || 1

          if (oldTx.payment_source_type && oldTx.payment_source_id) {
            const compName = oldTx.company?.name || ''
            await modifyPaymentSourceBalance(
              oldTx.payment_source_type, 
              oldTx.payment_source_id, 
              oldTx.amount, 
              oldTx.currency || 'TRY', 
              oldRate, 
              'reverse', 
              oldTx.id, 
              oldTx.tx_date, 
              oldTx.description, 
              compName, 
              oldTx.company_id || null
            )
          }

          // Varsa bu gidere ait yapılmış mahsup virmanlarını temizle ve bakiyelerini güncelle
          const settleTransferKey = `EXP-SETTLE-${txId}`
          
          const { data: relatedCardTxs } = await supabase.from('card_transactions').select('card_id').like('description', `%[${settleTransferKey}]%`)
          if (relatedCardTxs && relatedCardTxs.length > 0) {
            await supabase.from('card_transactions').delete().like('description', `%[${settleTransferKey}]%`)
            for (const rc of relatedCardTxs) {
              await recalculateAbsoluteCardDebt(rc.card_id)
            }
          }

          const { data: relatedCashTxs } = await supabase.from('cash_transactions').select('cash_register_id').eq('transfer_id', settleTransferKey)
          if (relatedCashTxs && relatedCashTxs.length > 0) {
            await supabase.from('cash_transactions').delete().eq('transfer_id', settleTransferKey)
            for (const rc of relatedCashTxs) {
              await recalculateAbsoluteCashBalance(rc.cash_register_id)
            }
          }

          const { data: relatedBankTxs } = await supabase.from('bank_transactions').select('bank_account_id').eq('transfer_id', settleTransferKey)
          if (relatedBankTxs && relatedBankTxs.length > 0) {
            await supabase.from('bank_transactions').delete().eq('transfer_id', settleTransferKey)
            for (const rb of relatedBankTxs) {
              await recalculateAbsoluteBankBalance(rb.bank_account_id)
            }
          }

          // Varsa bu gidere ait mağaza pos_transactions kaydını da temizle
          const relatedExpTrf = oldTx.transfer_id || `EXP-${oldTx.id}`
          await supabase
            .from('pos_transactions')
            .delete()
            .eq('date', oldTx.tx_date)
            .eq('category_id', 'gider')
            .or(`description.like.%[${relatedExpTrf}]%,description.like.%[EXP-${oldTx.id}]%`)

          await supabase.from('expense_transactions').delete().eq('id', txId)
          
          await logActivity('expense', 'DELETE', `Gider silindi ve iade edildi: ${oldTx.description}`, txId, oldTx.amount, oldTx.currency || 'TRY', oldTx, null, oldTx.company_id)

          toast.success('Gider silindi ve tutar hesaba iade edildi.')
          fetchExpenses()
          fetchPaymentSources()
          fetchCardTransactions()
        } catch (err: any) { 
          toast.error("Silme Hatası: " + err.message) 
        }
      }
    })
  }

  // Ortak Kart Mahsup Virmanı Açma
  function handleOpenSettlement(expense: ExpenseTransaction, card: CreditCardItem) {
    const compName = expense.company?.name || companies.find(c => c.id === expense.company_id)?.name || 'Şirket'
    setSettlingExpense({
      id: expense.id,
      title: expense.description || 'Gider Mahsubu',
      amount: expense.amount,
      currency: expense.currency || 'TRY',
      companyId: expense.company_id,
      companyName: compName,
      cardId: card.id,
      cardName: card.name
    })

    setSettleTargetMode('card')
    setSettleTargetType('bank')
    const personalBanks = banks.filter(b => !b.company_id || companies.find(c => c.id === b.company_id)?.is_personal)
    setSettleTargetId(personalBanks[0]?.id || '')

    const companyCashes = cashes.filter(c => c.company_id === expense.company_id)
    if (companyCashes.length > 0) {
      setSettleSourceType('cash')
      setSettleSourceId(companyCashes[0].id)
    } else {
      const companyBanks = banks.filter(b => b.company_id === expense.company_id)
      setSettleSourceType('bank')
      setSettleSourceId(companyBanks[0]?.id || '')
    }

    setSettleDate(getLocalTodayISO())
    setSettleModalOpen(true)
  }

  // Ortak Kart Mahsup Virmanı Gerçekleştirme
  async function handleExecuteSettlement(e: React.FormEvent) {
    e.preventDefault()
    if (!settlingExpense || !settleSourceId) {
      toast.error('Lütfen ödemenin çıkacağı kasa veya bankayı seçin.')
      return
    }
    if (settleTargetMode === 'personal' && !settleTargetId) {
      toast.error('Lütfen iadenin yatırılacağı şahsi hesap veya kasayı seçin.')
      return
    }
    setSettleLoading(true)

    try {
      const transferKey = `EXP-SETTLE-${settlingExpense.id}`
      const amount = settlingExpense.amount
      const curr = settlingExpense.currency || 'TRY'
      const compName = settlingExpense.companyName

      const sourceDesc = settleTargetMode === 'personal'
        ? `[Mahsup İadesi] ${settlingExpense.title} - Şahsi hesaba aktarıldı`
        : `[Mahsup Virmanı] ${settlingExpense.title} - Ortak Kart (${settlingExpense.cardName}) borcu için merkeze aktarıldı`

      // 1. Şirket Kasa veya Bankasından Çıkış
      if (settleSourceType === 'cash') {
        const { error: cashErr } = await supabase.from('cash_transactions').insert([{
          cash_register_id: settleSourceId,
          company_id: settlingExpense.companyId,
          amount: amount,
          currency: curr,
          exchange_rate: 1,
          tx_type: 'out',
          is_transfer: true,
          transfer_id: transferKey,
          tx_date: settleDate,
          description: sourceDesc
        }])
        if (cashErr) throw cashErr
        await recalculateAbsoluteCashBalance(settleSourceId)
      } else {
        const { error: bankErr } = await supabase.from('bank_transactions').insert([{
          bank_account_id: settleSourceId,
          company_id: settlingExpense.companyId,
          amount: amount,
          currency: curr,
          exchange_rate: 1,
          tx_type: 'out',
          is_transfer: true,
          status: 'completed',
          transfer_id: transferKey,
          tx_date: settleDate,
          description: sourceDesc
        }])
        if (bankErr) throw bankErr
        await recalculateAbsoluteBankBalance(settleSourceId)
      }

      // 2. Hedef İşlem: Kredi Kartı mı yoksa Şahsi Hesap mı?
      if (settleTargetMode === 'card') {
        const { error: cardErr } = await supabase.from('card_transactions').insert([{
          card_id: settlingExpense.cardId,
          company_id: null,
          amount: amount,
          tx_type: 'payment',
          tx_date: settleDate,
          transfer_id: transferKey,
          description: `[Mahsup Virmanı] ${settlingExpense.companyName} tarafından ${settleSourceType === 'cash' ? 'kasa' : 'banka'} virmanıyla ödendi (${settlingExpense.title}) [${transferKey}]`
        }])
        if (cardErr) throw cardErr
        await recalculateAbsoluteCardDebt(settlingExpense.cardId)

        await logActivity(
          'financial_action',
          'CREATE',
          `Ortak Kart Mahsubu Virmanlandı: ${settlingExpense.title} (${amount} ${curr}) -> ${settlingExpense.cardName}`,
          settlingExpense.id,
          amount,
          curr,
          null,
          {
            source_type: settleSourceType,
            source_id: settleSourceId,
            card_id: settlingExpense.cardId,
            transfer_key: transferKey
          },
          settlingExpense.companyId
        )

        toast.success('Ortak kart mahsup virmanı başarıyla tamamlandı. Borç kapatıldı.')
      } else {
        const personalComp = companies.find(c => c.is_personal)
        const personalCompId = personalComp?.id || null
        const targetDesc = `[Mahsup İadesi Geldi] ${compName} tarafından gider iadesi (${settlingExpense.title})`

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
            transfer_id: transferKey,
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
            transfer_id: transferKey,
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
          settlingExpense.id,
          amount,
          curr,
          null,
          { source_type: settleSourceType, source_id: settleSourceId, target_type: settleTargetType, target_id: settleTargetId },
          settlingExpense.companyId
        )

        toast.success('Mahsup iadesi başarıyla tamamlandı. Şirket nakdinden düşüldü ve şahsi hesabınıza aktarıldı (kart borcuna mükerrer ödeme yapılmadı).')
      }

      setSettleModalOpen(false)
      setSettlingExpense(null)
      fetchPaymentSources()
      fetchCardTransactions()
      fetchExpenses()
    } catch (err: any) {
      console.error(err)
      toast.error('Virman işlemi sırasında hata oluştu: ' + (err.message || 'Bilinmeyen hata'))
    } finally {
      setSettleLoading(false)
    }
  }

  // Şablondan Formu Hızlı Doldurma
  function handleFillFromTemplate(tmpl: RecurringTemplate) {
    setTxCompanyId(tmpl.company_id)
    if (tmpl.category_id) setTxCategoryId(tmpl.category_id)
    if (tmpl.amount > 0) setTxAmount(tmpl.amount.toString())
    setTxCurrency(tmpl.currency)
    if (tmpl.currency === 'USD') setTxExchangeRate(rates.USD.toString())
    else if (tmpl.currency === 'EUR') setTxExchangeRate(rates.EUR.toString())
    else setTxExchangeRate('1')
    setTxDesc(`${tmpl.title} - ${currentMonthName}`)
    if (tmpl.default_source_type && tmpl.default_source_id) {
      setPaymentSource(`${tmpl.default_source_type}|${tmpl.default_source_id}`)
    }
    toast.success(`"${tmpl.title}" bilgileri forma yüklendi.`)
  }

  function handleTxCurrencyChange(newCurr: 'TRY' | 'USD' | 'EUR') {
    if (newCurr === txCurrency) return
    const currentRate = parseFloat(txExchangeRate) || (txCurrency === 'EUR' ? rates.EUR : rates.USD) || 1
    const currentAmt = parseFloat(txAmount) || 0

    if (newCurr === 'TRY') {
      if (currentAmt > 0) {
        setTxAmount((currentAmt * currentRate).toFixed(2))
      }
      setTxCurrency('TRY')
      setTxExchangeRate('1')
    } else {
      const targetRate = newCurr === 'EUR' ? rates.EUR : rates.USD
      if (currentAmt > 0 && txCurrency === 'TRY') {
        setTxAmount((currentAmt / targetRate).toFixed(2))
      }
      setTxCurrency(newCurr)
      setTxExchangeRate(targetRate.toString())
    }
  }

  const selectedSourceCurrency = useMemo(() => {
    if (quickPaySourceType === 'card') return 'TRY'
    if (quickPaySourceType === 'bank') {
      return banks.find(b => b.id === quickPaySourceId)?.currency || 'TRY'
    }
    if (quickPaySourceType === 'cash') {
      return cashes.find(c => c.id === quickPaySourceId)?.currency || 'TRY'
    }
    return 'TRY'
  }, [quickPaySourceType, quickPaySourceId, banks, cashes])

  const quickPayDeductionInfo = useMemo(() => {
    const amt = parseFloat(quickPayAmount) || 0
    const rate = quickPayCurrency === 'TRY' ? 1 : (parseFloat(quickPayExchangeRate) || 1)
    
    let amountInTry = quickPayCurrency === 'TRY' ? amt : amt * rate
    let finalDeducted = amountInTry
    if (selectedSourceCurrency === quickPayCurrency) finalDeducted = amt
    else if (selectedSourceCurrency === 'USD') finalDeducted = rates.USD > 0 ? (amountInTry / rates.USD) : amountInTry
    else if (selectedSourceCurrency === 'EUR') finalDeducted = rates.EUR > 0 ? (amountInTry / rates.EUR) : amountInTry
    
    return {
      amountInTry,
      finalDeducted,
      currency: selectedSourceCurrency
    }
  }, [quickPayAmount, quickPayCurrency, quickPayExchangeRate, selectedSourceCurrency, rates])

  const getPaymentSourceName = (type: string, id: string) => {
    if (type === 'cash') return cashes.find(c => c.id === id)?.name || 'Kasa'
    if (type === 'bank') {
      const b = banks.find(b => b.id === id)
      if (!b) return 'Banka'
      return b.account_name ? `${b.bank_name} - ${b.account_name} (${b.currency})` : `${b.bank_name} (${b.currency})`
    }
    if (type === 'card') return allCards.find(c => c.id === id)?.name || cards.find(c => c.id === id)?.name || 'Kredi Kartı'
    return ''
  }

  const getCompanyName = (id?: string | null) => {
    if (!id || id === 'common') return 'Ortak / Bağımsız'
    return companies.find(c => c.id === id)?.name || 'Merkez'
  }

  const getCategoryName = (id?: string) => {
    return categories.find(c => c.id === id)?.name || 'Genel'
  }

  const dateRange = useMemo(() => {
    return getPeriodDates(datePeriodFilter, customStartDate, customEndDate)
  }, [datePeriodFilter, customStartDate, customEndDate])

  // Filtreleme
  const filteredExpenses = expenses.filter(e => {
    const matchesSearch = 
      e.description?.toLowerCase().includes(searchTerm.toLowerCase()) || 
      e.category?.name?.toLowerCase().includes(searchTerm.toLowerCase()) || 
      e.company?.name?.toLowerCase().includes(searchTerm.toLowerCase())
    
    if (isRestricted && (!e.company_id || !profile?.allowed_companies?.includes(e.company_id))) {
      return false
    }

    const matchesCompany = selectedCompanyFilter === 'all' || e.company_id === selectedCompanyFilter
    const matchesCategory = selectedCategoryFilter === 'all' || e.category_id === selectedCategoryFilter

    const txDate = (e.tx_date || (e as any).created_at || '').substring(0, 10)
    if (dateRange.start && txDate && txDate < dateRange.start) return false
    if (dateRange.end && txDate && txDate > dateRange.end) return false
    if ((dateRange.start || dateRange.end) && !txDate) return false

    return matchesSearch && matchesCompany && matchesCategory
  })

  const filteredTotalTRY = useMemo(() => {
    return filteredExpenses.reduce((sum, e) => {
      const rate = Number(e.exchange_rate) || 1
      return sum + (Number(e.amount) || 0) * rate
    }, 0)
  }, [filteredExpenses])

  const activeFilterSummary = useMemo(() => {
    const parts: string[] = []
    if (selectedCategoryFilter !== 'all') {
      parts.push(getCategoryName(selectedCategoryFilter))
    }
    if (selectedCompanyFilter !== 'all') {
      parts.push(getCompanyName(selectedCompanyFilter))
    }
    if (searchTerm.trim()) {
      parts.push(`"${searchTerm.trim()}"`)
    }
    return parts.length > 0 ? parts.join(' • ') : 'Tüm Giderler'
  }, [selectedCategoryFilter, selectedCompanyFilter, searchTerm, categories, companies])

  const periodLabel = useMemo(() => {
    if (datePeriodFilter === 'all') return 'Tüm Zamanlar'
    if (datePeriodFilter === 'today') return 'Bugün'
    if (datePeriodFilter === 'thisWeek') {
      const dates = getPeriodDates('thisWeek')
      return `Bu Hafta (${formatDateTR(dates.start || '')} - ${formatDateTR(dates.end || '')})`
    }
    if (datePeriodFilter === 'thisMonth') {
      return 'Bu Ay'
    }
    if (datePeriodFilter === 'lastMonth') {
      return 'Geçen Ay'
    }
    if (datePeriodFilter === 'custom') {
      if (customStartDate && customEndDate) {
        return `${formatDateTR(customStartDate)} - ${formatDateTR(customEndDate)}`
      } else if (customStartDate) {
        return `${formatDateTR(customStartDate)} sonrası`
      } else if (customEndDate) {
        return `${formatDateTR(customEndDate)} öncesi`
      }
      return 'Özel Tarih Aralığı'
    }
    return ''
  }, [datePeriodFilter, customStartDate, customEndDate])

  const totalCommercialTry = expenses
    .filter(e => {
      if (isRestricted && (!e.company_id || !profile?.allowed_companies?.includes(e.company_id))) return false
      return e.company && !e.company.is_personal && (selectedCompanyFilter === 'all' || e.company_id === selectedCompanyFilter)
    })
    .reduce((acc, e) => acc + (e.amount * (e.exchange_rate || 1)), 0)

  const totalPersonalTry = isRestricted ? 0 : expenses
    .filter(e => e.company && e.company.is_personal && (selectedCompanyFilter === 'all' || e.company_id === selectedCompanyFilter))
    .reduce((acc, e) => acc + (e.amount * (e.exchange_rate || 1)), 0)

  // =========================================================================================
  // --- BU AYIN SABİT GİDERLERİ TAKİP ŞERİDİ VERİLERİ ---
  // =========================================================================================
  const recurringStatusList = useMemo(() => {
    const targetTemplates = recurringTemplates.filter(t => {
      if (isRestricted && (!t.company_id || !profile?.allowed_companies?.includes(t.company_id))) return false
      // Takip başlangıç ayı kontrolü: Eğer şablonda başlangıç ayı tanımlıysa ve bu aydan sonraysa (örn: 2026-10 > 2026-09), bu ay takibi yapılmaz
      const startMonthKey = t.start_month ? t.start_month.substring(0, 7) : null
      if (startMonthKey && startMonthKey > currentYearMonth) return false
      const createdMonth = t.created_at ? t.created_at.substring(0, 7) : currentYearMonth
      if (!startMonthKey && createdMonth > currentYearMonth) return false
      // Eğer bu ay kullanıcı tarafından silinmişse (0 TL fatura / yok sayılmışsa) takipten çıkar
      if (t.skipped_months?.includes(currentYearMonth)) return false
      return selectedCompanyFilter === 'all' || t.company_id === selectedCompanyFilter
    })

    return targetTemplates.map(tmpl => {
      // Bu ay için eşleşen bir gider var mı?
      const matchedExpense = expenses.find(e => {
        if (getExpensePeriodKey(e.tx_date, e.description) !== currentYearMonth) return false
        if (e.transfer_id && e.transfer_id.includes(tmpl.id)) return true
        if (e.description?.toLowerCase().includes(tmpl.title.toLowerCase())) return true
        if (e.company_id === tmpl.company_id && e.category_id === tmpl.category_id && Math.abs(e.amount - tmpl.amount) < 0.01) return true
        return false
      })

      const isPaid = !!matchedExpense
      const effectiveDueDay = getEffectiveDueDay(tmpl.due_day, currentMonthDate)
      const diffDays = effectiveDueDay - currentDay

      return {
        template: tmpl,
        isPaid,
        matchedExpense,
        diffDays,
        effectiveDueDay
      }
    })
  }, [recurringTemplates, expenses, currentYearMonth, currentDay, selectedCompanyFilter, currentMonthDate, isRestricted, profile?.allowed_companies])

  // Geçmiş aylardan ödenmemiş kalan sabit giderler (Backlog)
  const pastUnpaidList = useMemo(() => {
    const list: Array<{
      template: RecurringTemplate
      monthKey: string
      monthLabel: string
      amount: number
      currency: 'TRY' | 'USD' | 'EUR'
      daysOverdue: number
      effectiveDueDay: number
    }> = []

    const targetTemplates = recurringTemplates.filter(t => {
      if (isRestricted && (!t.company_id || !profile?.allowed_companies?.includes(t.company_id))) return false
      return selectedCompanyFilter === 'all' || t.company_id === selectedCompanyFilter
    })

    const now = new Date()
    // Son 3 geçmiş ayı kontrol et (Ağustos, Temmuz, Haziran vb.)
    for (let i = 1; i <= 3; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
      const mKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      const mLabel = d.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })
      const lastDayOfPastMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()

      targetTemplates.forEach(tmpl => {
        const startMonthKey = tmpl.start_month ? tmpl.start_month.substring(0, 7) : null
        // Eğer şablonda özel başlangıç ayı tanımlıysa ve mKey < start_month ise atla
        if (startMonthKey && mKey < startMonthKey) return

        // Eğer başlangıç ayı tanımlı değilse, şablonun oluşturulma ayından öncesini atla
        const createdMonth = tmpl.created_at ? tmpl.created_at.substring(0, 7) : currentYearMonth
        if (!startMonthKey && mKey < createdMonth) return

        // Eğer bu ay kullanıcı tarafından silinmişse (0 TL fatura / yok sayılmışsa) atla
        if (tmpl.skipped_months?.includes(mKey)) return

        // Bu geçmiş ay için ödeme var mı?
        const isPaid = expenses.some(e => {
          if (!e.tx_date) return false
          if (getExpensePeriodKey(e.tx_date, e.description) !== mKey) return false

          if (e.transfer_id && e.transfer_id.includes(tmpl.id)) return true
          if (e.description?.toLowerCase().includes(tmpl.title.toLowerCase())) return true
          if (e.company_id === tmpl.company_id && e.category_id === tmpl.category_id && Math.abs(e.amount - tmpl.amount) < 0.01) return true
          return false
        })

        if (!isPaid) {
          const effDueDay = tmpl.due_day === 0 ? lastDayOfPastMonth : Math.min(tmpl.due_day, lastDayOfPastMonth)
          const pastDueDate = new Date(d.getFullYear(), d.getMonth(), effDueDay)
          const diffMs = now.getTime() - pastDueDate.getTime()
          const daysOverdue = Math.max(1, Math.floor(diffMs / (1000 * 60 * 60 * 24)))

          list.push({
            template: tmpl,
            monthKey: mKey,
            monthLabel: mLabel,
            amount: tmpl.amount,
            currency: tmpl.currency,
            daysOverdue,
            effectiveDueDay: effDueDay
          })
        }
      })
    }

    return list
  }, [recurringTemplates, expenses, selectedCompanyFilter, currentYearMonth, isRestricted, profile?.allowed_companies])

  const totalRecurringCount = recurringStatusList.length
  const paidRecurringCount = recurringStatusList.filter(r => r.isPaid).length
  const pendingRecurringCount = totalRecurringCount - paidRecurringCount

  const totalRecurringBudgetTRY = recurringStatusList.reduce((acc, r) => {
    if (r.isPaid && r.matchedExpense) {
      return acc + (r.matchedExpense.amount * (r.matchedExpense.exchange_rate || 1))
    }
    const rate = r.template.currency === 'USD' ? rates.USD : r.template.currency === 'EUR' ? rates.EUR : 1
    return acc + (r.template.amount * rate)
  }, 0)

  const paidRecurringTotalTRY = recurringStatusList.filter(r => r.isPaid).reduce((acc, r) => {
    const exp = r.matchedExpense!
    return acc + (exp.amount * (exp.exchange_rate || 1))
  }, 0)

  const pendingRecurringTotalTRY = recurringStatusList.filter(r => !r.isPaid).reduce((acc, r) => {
    const rate = r.template.currency === 'USD' ? rates.USD : r.template.currency === 'EUR' ? rates.EUR : 1
    return acc + (r.template.amount * rate)
  }, 0)

  const filteredTrackerList = useMemo(() => {
    if (trackerFilter === 'past_unpaid') {
      return pastUnpaidList.map(p => ({
        template: p.template,
        isPaid: false,
        matchedExpense: undefined as ExpenseTransaction | undefined,
        diffDays: -p.daysOverdue,
        effectiveDueDay: p.effectiveDueDay,
        isPastUnpaid: true,
        pastMonthLabel: p.monthLabel,
        pastMonthKey: p.monthKey
      }))
    }

    return recurringStatusList.filter(r => {
      if (trackerFilter === 'paid') return r.isPaid
      if (trackerFilter === 'pending') return !r.isPaid
      return true
    }).map(r => ({
      ...r,
      isPastUnpaid: false,
      pastMonthLabel: undefined as string | undefined,
      pastMonthKey: undefined as string | undefined
    }))
  }, [trackerFilter, pastUnpaidList, recurringStatusList])

  return (
    <div className="flex flex-col h-[calc(100vh-32px)] relative">
      <Toaster position="bottom-right" containerStyle={{ zIndex: 99999999 }} toastOptions={{ style: { background: '#0f172a', color: '#fff', border: '1px solid #1e293b', fontSize: '12px' } }} />

      {/* ÜST BİLGİ VE ÖZET KARTLARI */}
      <div style={{ animation: 'fadeInDown 0.4s both' }} className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-[#0d1322] border border-slate-800/80 p-4 rounded-xl shadow-md shrink-0 mb-3 transition-colors">
        <div className="flex items-center gap-3 text-white">
          <div className="p-2.5 bg-rose-500/10 text-rose-400 rounded-xl border border-rose-500/20"><Receipt size={24} /></div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-bold text-lg leading-none">Genel Giderler & Masraflar</h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 border border-slate-700 text-slate-300">
                {selectedCompanyFilter === 'all' 
                  ? (isRestricted && companies.length === 1 ? companies[0].name : 'Tüm Merkezler') 
                  : getCompanyName(selectedCompanyFilter)}
              </span>
            </div>
            <p className="text-[10px] text-slate-400 mt-1">Sabit (kira, fatura, maaş) ve operasyonel değişken masraf yönetimi</p>
          </div>
        </div>
        <div className="flex items-center gap-6 text-xs font-mono">
          <div className="flex flex-col items-end">
            <span className="text-[9px] text-slate-400 font-sans tracking-wide">TİCARİ ŞİRKET GİDERLERİ</span>
            <div className="flex gap-3 mt-0.5 font-bold">
              <span className="text-rose-400 text-xl">{formatMoney(totalCommercialTry, 'TRY').formatted}</span>
            </div>
          </div>
          {!isRestricted && (
            <>
              <div className="w-px h-8 bg-slate-800"></div>
              <div className="flex flex-col items-end">
                <span className="text-[9px] text-slate-500 font-sans tracking-wide">ŞAHSİ / EV GİDERLERİ</span>
                <div className="flex gap-3 mt-0.5 font-bold">
                  <span className="text-slate-300 text-lg">{formatMoney(totalPersonalTry, 'TRY').formatted}</span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ========================================================================================= */}
      {/* --- ANA ÇALIŞMA ALANI: SOL PANEL & SAĞ ALAN --- */}
      {/* ========================================================================================= */}
      <div className="flex flex-col lg:flex-row gap-4 flex-1 min-h-0">
        
        {/* SOL PANEL (MERKEZLER, SABİT ŞABLONLAR & KATEGORİLER) */}
        <div className="w-full lg:w-[360px] flex flex-col gap-3 shrink-0">
          
          {/* Şirket / Şahsi Dağılımları Paneli */}
          <div style={{ animation: 'fadeInUp 0.4s both 0.1s' }} className="bg-[#0d1322] border border-slate-800/80 rounded-xl flex flex-col shrink-0 max-h-[38%] shadow-lg">
            <div className="p-3 border-b border-slate-800/80 bg-[#0a0f1d] rounded-t-xl flex items-center justify-between shrink-0">
              <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                <Building size={14} className="text-indigo-400" /> Merkez Bazlı Dağılım
              </span>
              {selectedCompanyFilter !== 'all' && !isRestricted && (
                <button 
                  onClick={() => setSelectedCompanyFilter('all')} 
                  className="text-[10px] text-indigo-400 hover:text-indigo-300 underline font-medium"
                >
                  Filtreyi Temizle
                </button>
              )}
            </div>

            <div className="overflow-y-auto custom-scrollbar p-2 space-y-2">
              <div>
                <div className="text-[9px] font-bold text-slate-500 uppercase px-2 mb-1">Ticari Şirketler</div>
                <div className="space-y-1">
                  {companies.filter(c => !c.is_personal).map((c) => {
                    const compTotal = expenses.filter(e => e.company_id === c.id).reduce((acc, e) => acc + (e.amount * (e.exchange_rate || 1)), 0)
                    const isSelected = selectedCompanyFilter === c.id
                    return (
                      <div 
                        key={c.id} 
                        onClick={() => {
                          if (isRestricted) return
                          setSelectedCompanyFilter(isSelected ? 'all' : c.id)
                          setSearchTerm('')
                        }}
                        className={`flex items-center justify-between py-1.5 px-2.5 rounded-lg border cursor-pointer transition-all ${isSelected ? 'bg-indigo-950/60 border-indigo-500 text-white' : 'bg-[#070b14] border-slate-800/50 hover:border-slate-700'}`}
                      >
                        <div className="flex-1 min-w-0 pr-2 flex items-center gap-2">
                          <Building size={12} className={isSelected ? 'text-indigo-300 shrink-0' : 'text-indigo-400 shrink-0'} />
                          <h4 className="text-[11px] font-bold truncate">{c.name}</h4>
                        </div>
                        <div className="text-right shrink-0">
                          {compTotal > 0 ? <div className="text-[11px] font-mono font-bold text-rose-400">{formatMoney(compTotal, 'TRY').formatted}</div> : <span className="text-[10px] text-slate-600">-</span>}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              {!isRestricted && (
                <div>
                  <div className="text-[9px] font-bold text-slate-500 uppercase px-2 mb-1">Şahsi / Ev Merkezleri</div>
                  <div className="space-y-1">
                    {companies.filter(c => c.is_personal).map((c) => {
                      const compTotal = expenses.filter(e => e.company_id === c.id).reduce((acc, e) => acc + (e.amount * (e.exchange_rate || 1)), 0)
                      const isSelected = selectedCompanyFilter === c.id
                      return (
                        <div 
                          key={c.id} 
                          onClick={() => {
                            setSelectedCompanyFilter(isSelected ? 'all' : c.id)
                            setSearchTerm('')
                          }}
                          className={`flex items-center justify-between py-1.5 px-2.5 rounded-lg border cursor-pointer transition-all ${isSelected ? 'bg-slate-800 border-indigo-400 text-white' : 'bg-[#0f172a] border-slate-700/50 hover:border-slate-600'}`}
                        >
                          <div className="flex-1 min-w-0 pr-2 flex items-center gap-2">
                            <Home size={12} className="text-slate-400 shrink-0" />
                            <h4 className="text-[11px] font-bold truncate">{c.name}</h4>
                          </div>
                          <div className="text-right shrink-0">
                            {compTotal > 0 ? <div className="text-[11px] font-mono font-bold text-slate-300">{formatMoney(compTotal, 'TRY').formatted}</div> : <span className="text-[10px] text-slate-600">-</span>}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* SEKME KONTROLÜ: Sabit Şablonlar vs Gider Kategorileri */}
          <div style={{ animation: 'fadeInUp 0.4s both 0.2s' }} className="bg-[#0d1322] border border-slate-800/80 rounded-xl flex flex-col flex-1 min-h-0 shadow-lg">
            
            {/* Sekme Butonları */}
            <div className="p-2 border-b border-slate-800/80 bg-[#0a0f1d] rounded-t-xl flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1 bg-[#070b14] p-1 rounded-lg border border-slate-800 flex-1">
                <button
                  onClick={() => setActiveLeftTab('templates')}
                  className={`flex-1 py-1 px-2 rounded text-[11px] font-bold transition-all flex items-center justify-center gap-1 ${activeLeftTab === 'templates' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  <RefreshCw size={11} /> Sabit Şablonlar ({recurringTemplates.length})
                </button>
                <button
                  onClick={() => setActiveLeftTab('categories')}
                  className={`flex-1 py-1 px-2 rounded text-[11px] font-bold transition-all flex items-center justify-center gap-1 ${activeLeftTab === 'categories' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  <Tags size={11} /> Kategoriler ({categories.length})
                </button>
              </div>

              {activeLeftTab === 'templates' ? (
                <button 
                  onClick={openAddTemplateModal} 
                  className="bg-slate-700 hover:bg-slate-600 text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold transition-all active:scale-95 flex items-center gap-1 shrink-0"
                  title="Yeni Sabit Gider Şablonu Ekle"
                >
                  <Plus size={12}/> Yeni
                </button>
              ) : (
                <button 
                  onClick={openAddCategoryModal} 
                  className="bg-slate-700 hover:bg-slate-600 text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold transition-all active:scale-95 flex items-center gap-1 shrink-0"
                  title="Yeni Gider Kategorisi Ekle"
                >
                  <Plus size={12}/> Yeni
                </button>
              )}
            </div>

            {/* TAB 1: SABİT GİDER ŞABLONLARI LİSTESİ */}
            {activeLeftTab === 'templates' && (
              <div className="overflow-y-auto flex-1 custom-scrollbar p-2 space-y-1.5">
                {recurringTemplates.length === 0 ? (
                  <div className="flex flex-col items-center justify-center text-slate-500 text-[11px] py-8 opacity-70">
                    <RefreshCw size={24} className="mb-2 opacity-50" />
                    <p className="font-semibold">Henüz sabit gider tanımlanmadı.</p>
                    <p className="text-[10px] text-slate-500 mt-1 text-center max-w-[200px]">Merkeze ait kira, fatura, aidat vb. şablonları ekleyin.</p>
                  </div>
                ) : (
                  recurringTemplates
                    .filter(t => selectedCompanyFilter === 'all' || t.company_id === selectedCompanyFilter)
                    .map((tmpl) => {
                      const comp = companies.find(c => c.id === tmpl.company_id)
                      const isPersonal = comp?.is_personal

                      return (
                        <div 
                          key={tmpl.id}
                          className="p-2.5 rounded-lg border bg-[#070b14] border-slate-800/60 hover:border-slate-700 transition-all flex flex-col gap-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1.5 mb-1">
                                <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold truncate max-w-[120px] flex items-center gap-1 ${isPersonal ? 'bg-slate-800 text-slate-300' : 'bg-indigo-950/70 text-indigo-300'}`}>
                                  {isPersonal ? <Home size={9} /> : <Building size={9} />}
                                  {comp?.name || 'Merkez'}
                                </span>
                                <span className="text-[9px] text-slate-500 bg-slate-900 px-1.5 py-0.5 rounded font-mono">
                                  {tmpl.due_day === 0 ? '⭐ Her Ay Sonu' : `Her ayın ${tmpl.due_day}. günü`}
                                </span>
                                {tmpl.start_month && tmpl.start_month.substring(0, 7) > currentYearMonth && (
                                  <span className="text-[9px] text-amber-400 bg-amber-500/10 border border-amber-500/30 px-1.5 py-0.5 rounded font-medium flex items-center gap-1">
                                    <Clock size={9} /> {tmpl.start_month.substring(0, 7)} Başlayacak
                                  </span>
                                )}
                              </div>
                              <h4 className="text-[11px] font-bold text-slate-200 truncate">{tmpl.title}</h4>
                            </div>

                            <div className="text-right shrink-0">
                              <div className="text-[11px] font-mono font-bold text-rose-400">
                                {formatMoney(tmpl.amount, tmpl.currency).formatted}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between text-[9px] text-slate-500 pt-1 border-t border-slate-800/40">
                            <div className="flex items-center gap-1 truncate max-w-[170px]">
                              {tmpl.default_source_type === 'card' && <CreditCard size={10} className="text-amber-400 shrink-0" />}
                              {tmpl.default_source_type === 'bank' && <Landmark size={10} className="text-blue-400 shrink-0" />}
                              {tmpl.default_source_type === 'cash' && <Wallet size={10} className="text-emerald-400 shrink-0" />}
                              <span className="truncate text-slate-400">{tmpl.default_source_id ? getPaymentSourceName(tmpl.default_source_type || '', tmpl.default_source_id) : 'Ödeme Kaynağı Belirtilmemiş'}</span>
                            </div>

                            <div className="flex items-center gap-2">
                              <button 
                                onClick={() => openQuickPayModal(tmpl)}
                                className="text-indigo-400 hover:text-indigo-300 font-bold flex items-center gap-0.5"
                                title="Bu Şablonla Hızlı Öde"
                              >
                                <Zap size={10} /> Öde
                              </button>
                              <button onClick={() => openEditTemplateModal(tmpl)} className="text-slate-500 hover:text-amber-400 transition-colors" title="Düzenle">
                                <Edit3 size={11} />
                              </button>
                              <button onClick={() => handleDeleteTemplate(tmpl.id)} className="text-slate-600 hover:text-rose-400 transition-colors" title="Sil">
                                <Trash2 size={11} />
                              </button>
                            </div>
                          </div>
                        </div>
                      )
                    })
                )}
              </div>
            )}

            {/* TAB 2: KATEGORİLER LİSTESİ */}
            {activeLeftTab === 'categories' && (
              <div className="overflow-y-auto flex-1 custom-scrollbar p-2 space-y-1.5 flex flex-col">
                <div className="flex items-center justify-between gap-1 mb-1.5 pb-1.5 border-b border-slate-800/60 text-[10px]">
                  <div className="flex items-center gap-1">
                    <span className="text-slate-500 mr-1">Tür:</span>
                    <button 
                      onClick={() => setCategoryTypeFilter('all')} 
                      className={`px-1.5 py-0.5 rounded ${categoryTypeFilter === 'all' ? 'bg-slate-700 text-white font-bold' : 'text-slate-400 hover:text-white'}`}
                    >
                      Tümü
                    </button>
                    <button 
                      onClick={() => setCategoryTypeFilter('fixed')} 
                      className={`px-1.5 py-0.5 rounded flex items-center gap-1 ${categoryTypeFilter === 'fixed' ? 'bg-indigo-900/60 text-indigo-300 font-bold border border-indigo-500/30' : 'text-slate-400 hover:text-indigo-300'}`}
                    >
                      🔄 Sabit
                    </button>
                    <button 
                      onClick={() => setCategoryTypeFilter('variable')} 
                      className={`px-1.5 py-0.5 rounded flex items-center gap-1 ${categoryTypeFilter === 'variable' ? 'bg-amber-900/60 text-amber-300 font-bold border border-amber-500/30' : 'text-slate-400 hover:text-amber-300'}`}
                    >
                      ⚡ Değişken
                    </button>
                  </div>
                  {selectedCategoryFilter !== 'all' && (
                    <button
                      onClick={() => setSelectedCategoryFilter('all')}
                      className="text-[9px] text-indigo-400 hover:text-indigo-300 font-bold underline"
                    >
                      Filtreyi Kaldır
                    </button>
                  )}
                </div>

                <div className="space-y-1.5 flex-1">
                  {categories.length === 0 ? (
                    <div className="flex flex-col items-center justify-center text-slate-500 text-[11px] py-8 opacity-60">
                      <Tags size={24} className="mb-2" />
                      <p>Kategori bulunamadı.</p>
                    </div>
                  ) : (
                    categories
                      .filter(c => categoryTypeFilter === 'all' || c.type === categoryTypeFilter)
                      .filter(c => !isRestricted || !c.company_id || profile?.allowed_companies?.includes(c.company_id))
                      .map((c) => {
                        const catTotal = expenses.filter(e => e.category_id === c.id).reduce((acc, e) => acc + (e.amount * (e.exchange_rate || 1)), 0)
                        const comp = c.company_id ? companies.find(comp => comp.id === c.company_id) : null
                          const isCategorySelected = selectedCategoryFilter === c.id
                          return (
                            <div 
                              key={c.id} 
                              onClick={() => {
                                if (isCategorySelected) {
                                  setSelectedCategoryFilter('all')
                                } else {
                                  setSelectedCategoryFilter(c.id)
                                  setSearchTerm('')
                                }
                              }}
                              className={`flex items-center justify-between py-2 px-3 rounded-lg border cursor-pointer transition-all ${
                                isCategorySelected 
                                  ? 'bg-indigo-950/70 border-indigo-500 ring-1 ring-indigo-500/50 shadow-md' 
                                  : 'bg-[#070b14] border-slate-800/50 hover:border-slate-700'
                              }`}
                            >
                              <div className="flex-1 min-w-0 pr-2 flex items-center gap-2">
                                <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold shrink-0 ${c.type === 'fixed' ? 'bg-indigo-950/80 text-indigo-300 border border-indigo-800/50' : 'bg-amber-950/60 text-amber-400 border border-amber-800/50'}`}>
                                  {c.type === 'fixed' ? 'Sabit' : 'Değişken'}
                                </span>
                                <h4 className={`text-[11px] truncate ${isCategorySelected ? 'font-bold text-white' : catTotal > 0 ? 'font-bold text-slate-200' : 'font-medium text-slate-400'}`}>
                                  {c.name}
                                </h4>
                                {comp && (
                                  <span className="text-[8px] px-1 py-0.2 rounded bg-indigo-950/80 text-indigo-300 border border-indigo-800/40 shrink-0">
                                    {comp.name}
                                  </span>
                                )}
                              </div>

                              <div className="text-right shrink-0 flex items-center gap-2">
                                {catTotal > 0 && (
                                  <div className="text-[11px] font-mono font-bold text-rose-400">
                                    {formatMoney(catTotal, 'TRY').formatted}
                                  </div>
                                )}
                                <div className="flex items-center gap-1.5 border-l border-slate-800 pl-2">
                                  <button onClick={(e) => { e.stopPropagation(); openEditCategoryModal(c) }} className="text-slate-500 hover:text-amber-400 transition-colors" title="Düzenle">
                                    <Edit3 size={11} />
                                  </button>
                                  <button onClick={(e) => { e.stopPropagation(); handleDeleteCategory(c.id) }} className="text-slate-600 hover:text-rose-400 transition-colors" title="Sil">
                                    <Trash2 size={11} />
                                  </button>
                                </div>
                              </div>
                            </div>
                          )
                      })
                  )}
                </div>
              </div>
            )}

          </div>
        </div>

        {/* SAĞ PANEL ALANI: ÜSTTE SABİT GİDER TAKİBİ, ALTTA GİDER FORMU & TABLOSU */}
        <div className="flex-1 flex flex-col gap-3 min-w-0 min-h-0">
          
          {/* ========================================================================================= */}
          {/* --- BU AYIN SABİT GİDERLERİ TAKİP ŞERİDİ (CURRENT MONTH RECURRING TRACKER) --- */}
          {/* ========================================================================================= */}
          <div style={{ animation: 'fadeInDown 0.4s both 0.1s' }} className="bg-gradient-to-r from-[#0d1322] via-[#0a1020] to-[#0d1322] border border-indigo-500/20 rounded-xl p-3 shadow-lg shrink-0">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 pb-2.5 mb-2.5 border-b border-slate-800/80">
              <div className="flex items-center gap-2.5">
                <div className="p-1.5 bg-indigo-500/10 text-indigo-400 rounded-lg border border-indigo-500/30">
                  <Calendar size={16} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-200 capitalize">{currentMonthName} Sabit Gider Takibi</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${paidRecurringCount === totalRecurringCount && totalRecurringCount > 0 ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30' : 'bg-amber-500/10 text-amber-400 border border-amber-500/30'}`}>
                      {paidRecurringCount} / {totalRecurringCount} Ödendi
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Aylık düzenli kira, aidat, fatura ve taahhütlerin güncel ödeme durumu
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 self-end sm:self-auto">
                {/* Filtre Butonları */}
                <div className="flex items-center gap-1 bg-[#070b14] border border-slate-800 p-0.5 rounded-lg text-[10px]">
                  <button 
                    onClick={() => setTrackerFilter('all')} 
                    className={`px-2 py-1 rounded transition-colors font-medium ${trackerFilter === 'all' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'}`}
                  >
                    Bu Ay ({totalRecurringCount})
                  </button>
                  <button 
                    onClick={() => setTrackerFilter('pending')} 
                    className={`px-2 py-1 rounded transition-colors font-medium flex items-center gap-1 ${trackerFilter === 'pending' ? 'bg-amber-900/40 text-amber-300 border border-amber-500/30' : 'text-slate-400 hover:text-amber-400'}`}
                  >
                    <Clock size={10} /> Bekleyenler ({pendingRecurringCount})
                  </button>
                  <button 
                    onClick={() => setTrackerFilter('paid')} 
                    className={`px-2 py-1 rounded transition-colors font-medium flex items-center gap-1 ${trackerFilter === 'paid' ? 'bg-emerald-900/40 text-emerald-300 border border-emerald-500/30' : 'text-slate-400 hover:text-emerald-400'}`}
                  >
                    <CheckCircle2 size={10} /> Ödenenler ({paidRecurringCount})
                  </button>
                  {pastUnpaidList.length > 0 && (
                    <button 
                      onClick={() => setTrackerFilter('past_unpaid')} 
                      className={`px-2 py-1 rounded transition-colors font-bold flex items-center gap-1 animate-pulse ${trackerFilter === 'past_unpaid' ? 'bg-rose-900/60 text-rose-200 border border-rose-500' : 'bg-rose-950/40 text-rose-400 border border-rose-500/40 hover:bg-rose-900/40'}`}
                    >
                      <AlertTriangle size={11} /> Geçmişten Kalanlar ({pastUnpaidList.length})
                    </button>
                  )}
                </div>

                {/* Görünüm Geçişi: Liste / Kart */}
                <div className="flex items-center gap-0.5 bg-[#070b14] border border-slate-800 p-0.5 rounded-lg">
                  <button
                    onClick={() => setTrackerLayout('list')}
                    className={`p-1 rounded transition-colors ${trackerLayout === 'list' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'}`}
                    title="Yoğun Liste Görünümü (Çoklu Ürün)"
                  >
                    <List size={13} />
                  </button>
                  <button
                    onClick={() => setTrackerLayout('grid')}
                    className={`p-1 rounded transition-colors ${trackerLayout === 'grid' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'}`}
                    title="Kart / Izgara Görünümü"
                  >
                    <LayoutGrid size={13} />
                  </button>
                </div>

                {totalRecurringCount > 0 && (
                  <div className="hidden 2xl:flex items-center gap-3 text-xs font-mono bg-[#070b14] px-2.5 py-1 rounded-lg border border-slate-800">
                    <div>
                      <span className="text-[9px] text-slate-500 block font-sans">Kalan:</span>
                      <span className="font-bold text-amber-400">{formatMoney(pendingRecurringTotalTRY, 'TRY').formatted}</span>
                    </div>
                    <div className="w-px h-5 bg-slate-800"></div>
                    <div>
                      <span className="text-[9px] text-slate-500 block font-sans">Ödenen:</span>
                      <span className="font-bold text-emerald-400">{formatMoney(paidRecurringTotalTRY, 'TRY').formatted}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Geçmiş Dönem Ödenmemiş Sabit Gider Uyarısı (Eğer varsa ve başka sekmedeyse) */}
            {pastUnpaidList.length > 0 && trackerFilter !== 'past_unpaid' && (
              <div className="mb-2 px-3 py-1.5 bg-rose-950/40 border border-rose-500/40 rounded-lg flex items-center justify-between text-xs animate-in fade-in duration-200">
                <div className="flex items-center gap-2 text-rose-300 font-bold">
                  <AlertTriangle size={13} className="text-rose-400 animate-pulse shrink-0" />
                  <span>Geçmiş dönemlerden ödenmemiş <strong>{pastUnpaidList.length} adet</strong> sabit gider borcu bulunuyor!</span>
                </div>
                <button
                  onClick={() => setTrackerFilter('past_unpaid')}
                  className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-bold transition-all cursor-pointer"
                >
                  Gecikmişleri İncele & Öde →
                </button>
              </div>
            )}

            {/* Çoklu Ürün Sığması İçin Liste / Kart Görünümü */}
            {totalRecurringCount === 0 && trackerFilter !== 'past_unpaid' ? (
              <div className="flex items-center justify-between py-2 px-3 bg-[#070b14]/70 border border-dashed border-slate-800 rounded-lg">
                <div className="flex items-center gap-2 text-slate-400 text-xs">
                  <Sparkles size={14} className="text-indigo-400" />
                  <span>Henüz tanımlı sabit gider şablonunuz bulunmuyor. Sol paneldeki <strong>Sabit Şablonlar</strong> sekmesinden ekleyebilirsiniz.</span>
                </div>
                <button 
                  onClick={openAddTemplateModal}
                  className="bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold px-3 py-1 rounded-md transition-all active:scale-95 flex items-center gap-1 shrink-0"
                >
                  <Plus size={12} /> Şablon Ekle
                </button>
              </div>
            ) : trackerLayout === 'list' ? (
              /* ========================================================================= */
              /* --- YOĞUN LİSTE GÖRÜNÜMÜ (COMPACT HIGH-DENSITY TABLE) --- */
              /* ========================================================================= */
              <div className="border border-slate-800/80 rounded-xl overflow-hidden bg-[#070b14]/80 max-h-52 overflow-y-auto custom-scrollbar">
                <table className="w-full text-left text-[11px] border-collapse">
                  <thead className="sticky top-0 bg-[#0a0f1d] z-10 text-[10px] text-slate-400 border-b border-slate-800/80 shadow-sm">
                    <tr>
                      <th className="py-2 px-3 font-semibold w-44">Durum / Vade</th>
                      <th className="py-2 px-3 font-semibold">Sabit Gider Tanımı</th>
                      <th className="py-2 px-3 font-semibold w-36">Merkez</th>
                      <th className="py-2 px-3 font-semibold w-28">Kategori</th>
                      <th className="py-2 px-3 font-semibold w-40">Ödeme Kaynağı</th>
                      <th className="py-2 px-3 font-semibold text-right w-28">Tutar</th>
                      <th className="py-2 px-3 font-semibold text-center w-24">Hızlı İşlem</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/40">
                    {filteredTrackerList.map(({ template: tmpl, isPaid, matchedExpense, diffDays, effectiveDueDay, isPastUnpaid, pastMonthLabel, pastMonthKey }) => {
                      const comp = companies.find(c => c.id === tmpl.company_id)
                      const isPersonal = comp?.is_personal
                      const catName = getCategoryName(tmpl.category_id)

                      let dueBadge = null
                      if (isPastUnpaid) {
                        dueBadge = (
                          <span className="inline-flex items-center gap-1.5 text-[9px] font-bold px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/50">
                            <AlertTriangle size={11} className="shrink-0 animate-pulse text-rose-400" /> {Math.abs(diffDays)} gün gecikti ({pastMonthLabel})
                          </span>
                        )
                      } else if (isPaid) {
                        dueBadge = (
                          <span className="inline-flex items-center gap-1.5 text-[9px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                            <CheckCircle2 size={11} className="shrink-0" /> Ödendi ({formatDateTR(matchedExpense!.tx_date)})
                          </span>
                        )
                      } else if (diffDays < 0) {
                        dueBadge = (
                          <span className="inline-flex items-center gap-1.5 text-[9px] font-bold px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/30">
                            <AlertTriangle size={11} className="shrink-0" /> {Math.abs(diffDays)} gün gecikti ({tmpl.due_day === 0 ? `Ay Sonu: ${effectiveDueDay}` : `Ayın ${effectiveDueDay}'i`})
                          </span>
                        )
                      } else if (diffDays === 0) {
                        dueBadge = (
                          <span className="inline-flex items-center gap-1.5 text-[9px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/30 animate-pulse">
                            <Clock size={11} className="shrink-0" /> Bugün son gün! ({tmpl.due_day === 0 ? 'Ay Sonu' : `Ayın ${effectiveDueDay}'i`})
                          </span>
                        )
                      } else {
                        dueBadge = (
                          <span className="inline-flex items-center gap-1.5 text-[9px] font-medium px-2 py-0.5 rounded-full bg-slate-800/90 text-slate-300 border border-slate-700">
                            <Calendar size={11} className="text-slate-400 shrink-0" /> {diffDays} gün kaldı ({tmpl.due_day === 0 ? `Ay Sonu: ${effectiveDueDay}` : `Ayın ${effectiveDueDay}'i`})
                          </span>
                        )
                      }

                      return (
                        <tr 
                          key={isPastUnpaid ? `past_${tmpl.id}_${pastMonthKey}` : tmpl.id} 
                          className={`hover:bg-slate-800/30 transition-colors ${isPaid ? 'opacity-85' : isPastUnpaid ? 'bg-rose-950/10' : ''}`}
                        >
                          <td className="py-2 px-3 align-middle">{dueBadge}</td>
                          <td className="py-2 px-3 align-middle">
                            <div className="font-bold text-slate-200 truncate max-w-[240px]" title={tmpl.title}>
                              {tmpl.title}
                              {isPastUnpaid && <span className="text-[9px] px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-300 font-bold ml-1.5">({pastMonthLabel})</span>}
                            </div>
                            {tmpl.note && (
                              <div className="text-[9px] text-slate-500 truncate max-w-[240px]">
                                {tmpl.note}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 align-middle">
                            <span className={`inline-flex items-center gap-1 text-[9px] px-2 py-0.5 rounded font-bold truncate max-w-[130px] ${isPersonal ? 'bg-slate-800 text-slate-300' : 'bg-indigo-950/70 text-indigo-300 border border-indigo-800/50'}`}>
                              {isPersonal ? <Home size={9} /> : <Building size={9} />}
                              {comp?.name || 'Ortak'}
                            </span>
                          </td>
                          <td className="py-2 px-3 align-middle text-slate-400 text-[10px] truncate max-w-[110px]">
                            {catName}
                          </td>
                          <td className="py-2 px-3 align-middle text-[10px]">
                            {isPaid ? (
                              <span className="inline-flex items-center gap-1 text-slate-400 truncate max-w-[150px]">
                                {matchedExpense?.payment_source_type === 'card' ? <CreditCard size={11} className="text-amber-400 shrink-0" /> : matchedExpense?.payment_source_type === 'bank' ? <Landmark size={11} className="text-blue-400 shrink-0" /> : <Wallet size={11} className="text-emerald-400 shrink-0" />}
                                <span className="truncate">{getPaymentSourceName(matchedExpense!.payment_source_type, matchedExpense!.payment_source_id)}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-slate-400 truncate max-w-[150px]">
                                {tmpl.default_source_type === 'card' && <CreditCard size={11} className="text-amber-400 shrink-0" />}
                                {tmpl.default_source_type === 'bank' && <Landmark size={11} className="text-blue-400 shrink-0" />}
                                {tmpl.default_source_type === 'cash' && <Wallet size={11} className="text-emerald-400 shrink-0" />}
                                <span className="truncate">{tmpl.default_source_id ? getPaymentSourceName(tmpl.default_source_type || '', tmpl.default_source_id) : 'Ödeme Kaynağı Seç'}</span>
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 align-middle text-right font-mono font-bold text-[12px]">
                            {isPaid && matchedExpense ? (
                              <div className="flex flex-col items-end">
                                <span className="text-emerald-400">
                                  {formatMoney(matchedExpense.amount, (matchedExpense.currency || tmpl.currency) as any).formatted}
                                </span>
                                {Math.abs(matchedExpense.amount - tmpl.amount) > 0.01 && (
                                  <span className="text-[9px] text-slate-500 font-normal line-through">
                                    {formatMoney(tmpl.amount, tmpl.currency).formatted}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-rose-400">
                                {formatMoney(tmpl.amount, tmpl.currency).formatted}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 align-middle text-center">
                            {isPaid ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                                <Check size={11} /> Ödendi
                              </span>
                            ) : (
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  onClick={() => openQuickPayModal(tmpl, pastMonthKey, pastMonthLabel)}
                                  className="bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold px-2.5 py-1 rounded-md transition-all active:scale-95 inline-flex items-center gap-1 shadow-sm shadow-indigo-950/40 cursor-pointer"
                                  title={isPastUnpaid ? `${pastMonthLabel} Borcunu Öde` : "Kredi Kartı veya Bankadan Hızlı Öde"}
                                >
                                  <Zap size={10} className="text-amber-300" /> Hızlı Öde
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDismissOccurrence(tmpl, pastMonthKey || currentYearMonth, pastMonthLabel || currentMonthName)}
                                  className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/30 transition-all cursor-pointer"
                                  title={`Bu Tekrarı Sil (${isPastUnpaid ? pastMonthLabel : currentMonthName} - 0 TL Fatura / Yok Say)`}
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              /* ========================================================================= */
              /* --- ALTERNATİF KART / IZGARA GÖRÜNÜMÜ --- */
              /* ========================================================================= */
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-3 gap-2.5 max-h-48 overflow-y-auto custom-scrollbar p-0.5">
                {filteredTrackerList.map(({ template: tmpl, isPaid, matchedExpense, diffDays, effectiveDueDay, isPastUnpaid, pastMonthLabel, pastMonthKey }) => {
                  const comp = companies.find(c => c.id === tmpl.company_id)
                  const isPersonal = comp?.is_personal
                  const catName = getCategoryName(tmpl.category_id)

                  let dueStatusBadge = null
                  if (isPastUnpaid) {
                    dueStatusBadge = (
                      <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/50">
                        <AlertTriangle size={10} className="shrink-0 text-rose-400 animate-pulse" /> {Math.abs(diffDays)} gün gecikti ({pastMonthLabel})
                      </span>
                    )
                  } else if (isPaid) {
                    dueStatusBadge = (
                      <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                        <CheckCircle2 size={10} /> Ödendi ({formatDateTR(matchedExpense!.tx_date)})
                      </span>
                    )
                  } else if (diffDays < 0) {
                    dueStatusBadge = (
                      <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/30">
                        <AlertTriangle size={10} /> {Math.abs(diffDays)} gün gecikti ({tmpl.due_day === 0 ? 'Ay Sonu' : `Ayın ${effectiveDueDay}'i`})
                      </span>
                    )
                  } else if (diffDays === 0) {
                    dueStatusBadge = (
                      <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/30 animate-pulse">
                        <Clock size={10} /> Bugün son gün! ({tmpl.due_day === 0 ? 'Ay Sonu' : `Ayın ${effectiveDueDay}'i`})
                      </span>
                    )
                  } else {
                    dueStatusBadge = (
                      <span className="inline-flex items-center gap-1 text-[9px] font-medium px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                        <Calendar size={10} /> {diffDays} gün kaldı ({tmpl.due_day === 0 ? `Ay Sonu: ${effectiveDueDay}` : `Ayın ${effectiveDueDay}'i`})
                      </span>
                    )
                  }

                  return (
                    <div 
                      key={isPastUnpaid ? `past_grid_${tmpl.id}_${pastMonthKey}` : tmpl.id} 
                      className={`p-2.5 rounded-xl border transition-all flex flex-col justify-between ${isPaid ? 'bg-[#070b14]/90 border-slate-800/80 hover:border-slate-700' : isPastUnpaid ? 'bg-rose-950/20 border-rose-500/40 hover:border-rose-500 shadow-md' : 'bg-[#0a0f1e] border-indigo-500/30 hover:border-indigo-400 shadow-md'}`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold truncate max-w-[120px] flex items-center gap-1 ${isPersonal ? 'bg-slate-800 text-slate-300' : 'bg-indigo-950/60 text-indigo-300 border border-indigo-800/50'}`}>
                            {isPersonal ? <Home size={9} /> : <Building size={9} />}
                            {comp?.name || 'Merkez'}
                          </span>
                          <span className="text-[9px] text-slate-500 truncate">{catName}</span>
                        </div>

                        <h4 className="text-[12px] font-bold text-slate-200 truncate mt-1" title={tmpl.title}>
                          {tmpl.title}
                          {isPastUnpaid && <span className="text-[8px] px-1 py-0.2 rounded bg-rose-500/20 text-rose-300 font-bold ml-1">({pastMonthLabel})</span>}
                        </h4>

                        <div className="mt-0.5">
                          {isPaid && matchedExpense ? (
                            <div className="flex items-baseline gap-1.5">
                              <span className="text-[13px] font-mono font-bold text-emerald-400">
                                {formatMoney(matchedExpense.amount, (matchedExpense.currency || tmpl.currency) as any).formatted}
                              </span>
                              {Math.abs(matchedExpense.amount - tmpl.amount) > 0.01 && (
                                <span className="text-[10px] font-mono text-slate-500 line-through">
                                  {formatMoney(tmpl.amount, tmpl.currency).formatted}
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="text-[13px] font-mono font-bold text-rose-400">
                              {formatMoney(tmpl.amount, tmpl.currency).formatted}
                            </div>
                          )}
                        </div>

                        <div className="mt-1.5">{dueStatusBadge}</div>
                      </div>

                      <div className="mt-2 pt-2 border-t border-slate-800/60 flex items-center justify-between gap-2">
                        {isPaid ? (
                          <div className="text-[9px] text-slate-500 truncate flex items-center gap-1">
                            {matchedExpense?.payment_source_type === 'card' ? <CreditCard size={10} className="text-amber-400" /> : matchedExpense?.payment_source_type === 'bank' ? <Landmark size={10} className="text-blue-400" /> : <Wallet size={10} className="text-emerald-400" />}
                            <span className="truncate">{getPaymentSourceName(matchedExpense!.payment_source_type, matchedExpense!.payment_source_id)}</span>
                          </div>
                        ) : (
                          <>
                            <div className="text-[9px] text-slate-400 flex items-center gap-1 truncate">
                              {tmpl.default_source_type === 'card' && <CreditCard size={10} className="text-amber-400" />}
                              {tmpl.default_source_type === 'bank' && <Landmark size={10} className="text-blue-400" />}
                              {tmpl.default_source_type === 'cash' && <Wallet size={10} className="text-emerald-400" />}
                              <span className="truncate">{tmpl.default_source_id ? getPaymentSourceName(tmpl.default_source_type || '', tmpl.default_source_id) : 'Ödeme Seç'}</span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                onClick={() => openQuickPayModal(tmpl, pastMonthKey, pastMonthLabel)}
                                className="bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold px-2 py-1 rounded-md transition-all active:scale-95 flex items-center gap-1 shadow-md shadow-indigo-950/40 shrink-0 cursor-pointer"
                                title={isPastUnpaid ? `${pastMonthLabel} Borcunu Öde` : "Kredi Kartı veya Bankadan Hızlı Öde"}
                              >
                                <Zap size={10} className="text-amber-300" /> Hızlı Öde
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDismissOccurrence(tmpl, pastMonthKey || currentYearMonth, pastMonthLabel || currentMonthName)}
                                className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/30 transition-all cursor-pointer"
                                title={`Bu Tekrarı Sil (${isPastUnpaid ? pastMonthLabel : currentMonthName} - 0 TL Fatura / Yok Say)`}
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* SAĞ PANEL: GİDER EKLEME FORMU & GİDERLER TABLOSU */}
          <div style={{ animation: 'fadeInUp 0.4s both 0.2s' }} className="flex-1 bg-[#0d1322] border border-slate-800/80 rounded-xl flex flex-col min-w-0 shadow-lg min-h-0 overflow-hidden">
            <div className="p-4 flex-1 flex flex-col min-h-0 relative z-0 overflow-y-auto lg:overflow-hidden custom-scrollbar">
            
            {/* Gider Ekleme Formu */}
            <div className="mb-4 bg-[#070b14] p-3 rounded-xl border border-slate-800 shrink-0 hover:border-slate-700 transition-colors">
              
              {/* Şablondan Hızlı Doldurma Seçeneği */}
              {recurringTemplates.length > 0 && (
                <div className="flex items-center justify-between mb-2.5 pb-2 border-b border-slate-800/60">
                  <div className="flex items-center gap-1.5 text-xs text-slate-300 font-medium">
                    <Sparkles size={14} className="text-indigo-400" />
                    <span>Şablondan Hızlı Doldur:</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <select 
                      onChange={(e) => {
                        const tmpl = recurringTemplates.find(t => t.id === e.target.value)
                        if (tmpl) handleFillFromTemplate(tmpl)
                        e.target.value = ''
                      }}
                      className="bg-[#0d1322] border border-slate-700 rounded px-2.5 py-1 text-[11px] text-slate-200 focus:outline-none focus:border-indigo-500 transition-colors"
                      defaultValue=""
                    >
                      <option value="" disabled>⚡ Sabit Şablon Seç...</option>
                      {recurringTemplates.map(t => (
                        <option key={t.id} value={t.id}>
                          {t.title} ({getCompanyName(t.company_id)} - {formatMoney(t.amount, t.currency).formatted})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <form onSubmit={handleAddExpense} className="flex flex-wrap items-end gap-2.5">
                <div className="w-28">
                  <label className="block text-[9px] text-slate-400 mb-0.5">Tarih</label>
                  <input type="date" required value={txDate} onChange={(e) => setTxDate(e.target.value)} className="w-full bg-[#0d1322] border border-slate-700 rounded px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none transition-colors" />
                </div>
                
                <div className="w-36">
                  <label className="block text-[9px] text-slate-400 mb-0.5">İlgili Merkez *</label>
                  <select 
                    value={txCompanyId} 
                    onChange={(e) => {
                      const newCompId = e.target.value
                      setTxCompanyId(newCompId)
                      if (paymentSource) {
                        const parts = paymentSource.split('|')
                        const pType = parts[0]
                        const pId = parts[1]
                        const { filteredCards: newCards, filteredBanks: newBanks, filteredCashes: newCashes } = getFilteredPaymentSources(newCompId)
                        const isValid = 
                          (pType === 'card' && newCards.some(c => c.id === pId)) ||
                          (pType === 'bank' && newBanks.some(b => b.id === pId)) ||
                          (pType === 'cash' && newCashes.some(c => c.id === pId))
                        if (!isValid) {
                          setPaymentSource('')
                        }
                      }
                    }} 
                    required 
                    disabled={isRestricted && companies.length === 1}
                    className="w-full bg-[#0d1322] border border-slate-700 rounded px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none transition-colors disabled:opacity-90 disabled:bg-[#070b14]"
                  >
                    {!isRestricted && <option value="" className="bg-[#0d1322]">Merkez Seç...</option>}
                    <optgroup label="Ticari Şirketler" className="bg-[#0d1322] text-slate-400 font-bold">
                      {companies.filter(c => !c.is_personal).map(c => <option key={c.id} value={c.id} className="text-slate-200 font-normal">{c.name}</option>)}
                    </optgroup>
                    {!isRestricted && (
                      <optgroup label="Şahsi / Ev Merkezleri" className="bg-[#0d1322] text-slate-400 font-bold">
                        {companies.filter(c => c.is_personal).map(c => <option key={c.id} value={c.id} className="text-slate-200 font-normal">{c.name}</option>)}
                      </optgroup>
                    )}
                  </select>
                </div>

                <div className="w-32">
                  <label className="block text-[9px] text-slate-400 mb-0.5">Kategori *</label>
                  <select value={txCategoryId} onChange={(e) => setTxCategoryId(e.target.value)} required className="w-full bg-[#0d1322] border border-slate-700 rounded px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none transition-colors">
                    <option value="">Kategori Seç...</option>
                    <optgroup label="🔄 Sabit Giderler">
                      {categories.filter(c => c.type === 'fixed' && (!isRestricted || !c.company_id || profile?.allowed_companies?.includes(c.company_id))).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </optgroup>
                    <optgroup label="⚡ Değişken Giderler">
                      {categories.filter(c => c.type === 'variable' && (!isRestricted || !c.company_id || profile?.allowed_companies?.includes(c.company_id))).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </optgroup>
                  </select>
                </div>

                <div className="w-44">
                  <label className="block text-[9px] text-slate-400 mb-0.5">Ödeme Kaynağı *</label>
                  <select value={paymentSource} onChange={(e) => setPaymentSource(e.target.value)} required className="w-full bg-[#0d1322] border border-slate-700 rounded px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none transition-colors">
                    <option value="">{txCompanyId ? 'Seçiniz...' : 'Önce Merkez Seçiniz...'}</option>
                    {formCards.length > 0 && (
                      <optgroup label="💳 Kredi Kartları">
                        {formCards.map(c => {
                          const isOtherComp = c.company_id && txCompanyId && c.company_id !== txCompanyId
                          const compTag = isOtherComp ? ` [${getCompanyName(c.company_id)} - Mahsuplu]` : ''
                          return (
                            <option key={`card|${c.id}`} value={`card|${c.id}`}>
                              {c.name}{compTag} (Borç: {formatMoney(c.current_debt, 'TRY').formatted})
                            </option>
                          )
                        })}
                      </optgroup>
                    )}
                    {formBanks.length > 0 && (
                      <optgroup label="🏦 Bankalar">
                        {formBanks.map(b => <option key={`bank|${b.id}`} value={`bank|${b.id}`}>{b.bank_name} - {b.account_name}</option>)}
                      </optgroup>
                    )}
                    {formCashes.length > 0 && (
                      <optgroup label="💵 Nakit Kasalar">
                        {formCashes.map(c => <option key={`cash|${c.id}`} value={`cash|${c.id}`}>{c.name}</option>)}
                      </optgroup>
                    )}
                  </select>
                </div>

                <div className="flex-1 min-w-[140px]">
                  <label className="block text-[9px] text-slate-400 mb-0.5">Açıklama</label>
                  <input type="text" required placeholder="Harcama detayı nedir?" value={txDesc} onChange={(e) => setTxDesc(e.target.value)} className="w-full bg-[#0d1322] border border-slate-700 rounded px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none transition-colors" />
                </div>

                <div className="w-16">
                  <label className="block text-[9px] text-slate-400 mb-0.5">Döviz</label>
                  <select value={txCurrency} onChange={(e) => handleTxCurrencyChange(e.target.value as any)} className="w-full bg-[#0d1322] border border-slate-700 rounded px-1.5 py-1.5 text-[11px] text-slate-200 focus:outline-none transition-colors">
                    <option value="TRY">₺</option>
                    <option value="USD">$</option>
                    <option value="EUR">€</option>
                  </select>
                </div>

                {txCurrency !== 'TRY' && (
                  <div className="w-16">
                    <label className="block text-[9px] text-slate-400 mb-0.5">Kur</label>
                    <input type="number" step="0.0001" required value={txExchangeRate} onChange={(e) => setTxExchangeRate(e.target.value)} className="w-full bg-rose-900/20 text-rose-300 border border-rose-500/30 rounded px-2 py-1.5 text-[11px] focus:outline-none font-mono transition-colors" />
                  </div>
                )}

                <div className="w-24">
                  <label className="block text-[9px] text-slate-400 mb-0.5">Tutar</label>
                  <input type="number" step="0.01" required placeholder="0.00" value={txAmount} onChange={(e) => setTxAmount(e.target.value)} className="w-full bg-[#0d1322] border border-slate-700 rounded px-2 py-1.5 text-[11px] text-rose-400 font-bold focus:outline-none font-mono transition-colors" />
                </div>

                <button type="submit" className="bg-rose-600 hover:bg-rose-700 text-white px-4 py-1.5 rounded-lg text-[11px] font-bold transition-all active:scale-95 h-[30px] flex items-center gap-1 shadow-md shadow-rose-950/40">
                  <Plus size={14} /> Ekle
                </button>
              </form>
            </div>

            {/* Arama Barı ve Filtre */}
            <div className="flex items-center gap-2 mb-2 bg-[#0a0f1d] p-2 rounded-lg border border-slate-800/80 shrink-0">
               <Search size={14} className="text-slate-500 ml-2" />
               <input 
                 type="text" 
                 placeholder="Giderler, merkezler veya kategoriler arasında ara..." 
                 value={searchTerm} 
                 onChange={(e) => setSearchTerm(e.target.value)} 
                 className="bg-transparent border-none text-xs text-white focus:outline-none w-full" 
               />
               {searchTerm && (
                 <button 
                   onClick={() => setSearchTerm('')} 
                   className="text-slate-500 hover:text-white mr-1 cursor-pointer p-0.5"
                   title="Aramayı Temizle"
                 >
                   <X size={12} />
                 </button>
               )}
               {selectedCompanyFilter !== 'all' && (
                 <span className="text-[10px] bg-indigo-950 text-indigo-300 border border-indigo-800 px-2 py-0.5 rounded-full shrink-0 flex items-center gap-1">
                   {getCompanyName(selectedCompanyFilter)}
                   <button onClick={() => setSelectedCompanyFilter('all')} className="hover:text-white"><X size={10} /></button>
                 </span>
               )}
               {selectedCategoryFilter !== 'all' && (
                 <span className="text-[10px] bg-purple-950 text-purple-300 border border-purple-800 px-2 py-0.5 rounded-full shrink-0 flex items-center gap-1">
                   {getCategoryName(selectedCategoryFilter)}
                   <button onClick={() => setSelectedCategoryFilter('all')} className="hover:text-white"><X size={10} /></button>
                 </span>
               )}
            </div>

            {/* Dönem Filtreleri ve Seçim Toplam Tutar Şeridi */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 mb-3 p-2 bg-gradient-to-r from-[#0d1322] via-[#0a0f1d] to-[#0d1322] border border-slate-800/90 rounded-lg shadow-sm shrink-0">
              {/* Sol: Dönem Butonları */}
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center gap-1 bg-[#060a12] p-0.5 rounded-lg border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setDatePeriodFilter('all')}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-all ${
                      datePeriodFilter === 'all'
                        ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-950/60'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                    }`}
                  >
                    Tümü
                  </button>
                  <button
                    type="button"
                    onClick={() => setDatePeriodFilter('thisMonth')}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-all ${
                      datePeriodFilter === 'thisMonth'
                        ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-950/60'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                    }`}
                  >
                    Bu Ay
                  </button>
                  <button
                    type="button"
                    onClick={() => setDatePeriodFilter('lastMonth')}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-all ${
                      datePeriodFilter === 'lastMonth'
                        ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-950/60'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                    }`}
                  >
                    Geçen Ay
                  </button>
                  <button
                    type="button"
                    onClick={() => setDatePeriodFilter('thisWeek')}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-all ${
                      datePeriodFilter === 'thisWeek'
                        ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-950/60'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                    }`}
                  >
                    Bu Hafta
                  </button>
                  <button
                    type="button"
                    onClick={() => setDatePeriodFilter('today')}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-all ${
                      datePeriodFilter === 'today'
                        ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-950/60'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                    }`}
                  >
                    Bugün
                  </button>
                  <button
                    type="button"
                    onClick={() => setDatePeriodFilter('custom')}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-all flex items-center gap-1 ${
                      datePeriodFilter === 'custom'
                        ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-950/60'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                    }`}
                  >
                    <Calendar size={11} />
                    Özel Aralık
                  </button>
                </div>

                {/* Özel Tarih Seçici Inputs */}
                {datePeriodFilter === 'custom' && (
                  <div className="flex items-center gap-1.5 bg-[#060a12] p-1 rounded-lg border border-indigo-500/40 animate-in fade-in duration-200">
                    <input
                      type="date"
                      value={customStartDate}
                      onChange={(e) => setCustomStartDate(e.target.value)}
                      className="bg-[#0e1629] border border-slate-700 text-slate-200 rounded px-2 py-0.5 text-[11px] focus:outline-none focus:border-indigo-500"
                      title="Başlangıç Tarihi"
                    />
                    <span className="text-slate-500 text-xs font-mono">-</span>
                    <input
                      type="date"
                      value={customEndDate}
                      onChange={(e) => setCustomEndDate(e.target.value)}
                      className="bg-[#0e1629] border border-slate-700 text-slate-200 rounded px-2 py-0.5 text-[11px] focus:outline-none focus:border-indigo-500"
                      title="Bitiş Tarihi"
                    />
                    {(customStartDate || customEndDate) && (
                      <button
                        type="button"
                        onClick={() => { setCustomStartDate(''); setCustomEndDate('') }}
                        className="text-slate-400 hover:text-white p-0.5"
                        title="Tarihleri Sıfırla"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Sağ: Seçime Göre Toplam Tutar Özeti */}
              <div className="flex items-center gap-3 bg-[#060a12] border border-slate-800/80 px-3 py-1 rounded-lg shrink-0 self-stretch sm:self-auto justify-between sm:justify-end">
                <div className="text-right">
                  <div className="text-[10px] text-slate-400 flex items-center gap-1.5 justify-end">
                    <span className="text-indigo-400 font-medium">{periodLabel}</span>
                    <span className="w-1 h-1 rounded-full bg-slate-600"></span>
                    <span className="font-semibold text-slate-300">{filteredExpenses.length} işlem</span>
                  </div>
                  <div className="text-[10px] font-medium text-slate-400 max-w-[220px] truncate text-right">
                    {activeFilterSummary}
                  </div>
                </div>
                <div className="border-l border-slate-800 pl-3 flex flex-col items-end">
                  <span className="text-[9px] uppercase tracking-wider text-rose-400/80 font-bold">Toplam Tutar</span>
                  <span className="text-sm sm:text-base font-mono font-black text-rose-400 leading-none">
                    {formatMoney(filteredTotalTRY, 'TRY').formatted}
                  </span>
                </div>
              </div>
            </div>

            {/* Gider Tablosu */}
            <div className="border border-slate-800/80 rounded-lg overflow-auto custom-scrollbar flex-1 min-h-0">
              <table className="w-full text-left text-[11px] relative">
                <thead className="sticky top-0 bg-[#0a0f1d] z-10 border-b border-slate-800 shadow-sm">
                  <tr className="border-b border-slate-800/80 text-slate-400">
                    <th className="p-2.5 font-medium bg-[#0a0f1d]">Tarih</th>
                    <th className="p-2.5 font-medium bg-[#0a0f1d]">Kategori & Merkez</th>
                    <th className="p-2.5 font-medium bg-[#0a0f1d]">Açıklama & Kaynak</th>
                    <th className="p-2.5 font-medium text-right text-rose-400 bg-[#0e1629]">Çıkan Tutar</th>
                    <th className="p-2.5 font-medium text-center w-12 bg-[#0a0f1d]">İşlem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50">
                  {filteredExpenses.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-10 text-center">
                        <div className="flex flex-col items-center justify-center text-slate-500 gap-2 opacity-60 animate-in fade-in duration-500">
                           <RefreshCw size={24} className="opacity-40" />
                           <p className="font-bold">Kayıtlı gider bulunmuyor.</p>
                        </div>
                      </td>
                    </tr>
                  ) : filteredExpenses.map((t, index) => {
                      const rateStr = t.exchange_rate && t.exchange_rate !== 1 ? `Kur: ${t.exchange_rate} ➔ ` : ''
                      const tryEquivalent = t.amount * (t.exchange_rate || 1)
                      const isPersonal = t.company?.is_personal
                      const catName = t.category?.name ? parseCategoryRow('', t.category.name).category?.name || t.category.name : 'Genel'

                      return (
                      <tr 
                        key={t.id} 
                        style={{ animation: 'fadeSlideRight 0.4s both', animationDelay: `${0.2 + (index * 0.03)}s` }}
                        className="hover:bg-slate-800/30 font-mono transition-colors"
                      >
                        <td className="p-2.5 text-slate-400 align-top">{formatDateTR(t.tx_date)}</td>
                        <td className="p-2.5 text-slate-300 font-sans font-medium align-top flex flex-col items-start gap-1">
                          <span className="bg-slate-800 px-2 py-0.5 rounded-full text-[10px]">{catName}</span>
                          <span className={`text-[9px] flex items-center gap-1 ${isPersonal ? 'text-slate-400' : 'text-indigo-400'}`}>
                            {isPersonal ? <Home size={10}/> : <Building size={10}/>}
                            {t.company?.name || 'Ortak / Bağımsız'}
                          </span>
                        </td>
                        <td className="p-2.5 text-slate-200 font-sans align-top">
                          <div className="mb-1 font-medium">{t.description}</div>
                          {t.payment_source_type && t.payment_source_id && (() => {
                            const card = t.payment_source_type === 'card' ? (allCards.find(c => c.id === t.payment_source_id) || cards.find(c => c.id === t.payment_source_id)) : null
                            const isCommonCard = t.payment_source_type === 'card' && needsCardSettlement(t.company_id, card, banks, cashes)
                            const isSettled = isCommonCard ? (cardTxs.some(ctx => (ctx.transfer_id === `EXP-SETTLE-${t.id}` || ctx.description?.includes(`[EXP-SETTLE-${t.id}]`)) && ctx.tx_type === 'payment') || settledTransferKeys.has(`EXP-SETTLE-${t.id}`)) : false

                            return (
                              <div className="flex flex-col gap-0.5">
                                <div className="text-[9px] text-slate-500 flex items-center gap-1">
                                  {t.payment_source_type === 'cash' ? <Wallet size={10} className="text-emerald-400"/> : t.payment_source_type === 'bank' ? <Landmark size={10} className="text-blue-400"/> : <CreditCard size={10} className="text-amber-400"/>} 
                                  Çıkış: <strong className="text-slate-400">{getPaymentSourceName(t.payment_source_type, t.payment_source_id)}</strong>
                                </div>
                                {isCommonCard && (
                                  <div className="flex items-center gap-2 mt-1">
                                    {isSettled ? (
                                      <span className="inline-flex items-center gap-1 text-[9px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 px-1.5 py-0.5 rounded font-medium">
                                        <CheckCircle2 size={10} /> Mahsup Kapatıldı
                                      </span>
                                    ) : (
                                      <div className="flex items-center gap-1.5">
                                        <span className="inline-flex items-center gap-1 text-[9px] bg-amber-500/15 text-amber-300 border border-amber-500/30 px-1.5 py-0.5 rounded font-semibold">
                                          <AlertTriangle size={10} className="text-amber-400" /> Merkeze Virman Bekliyor
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => handleOpenSettlement(t, card!)}
                                          className="text-[9px] bg-amber-600 hover:bg-amber-500 text-white font-bold px-2 py-0.5 rounded transition-all shadow-sm flex items-center gap-1 cursor-pointer"
                                        >
                                          Virmanla →
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            )
                          })()}
                        </td>
                        <td className="p-2.5 text-right text-rose-400 font-bold align-top leading-tight bg-slate-800/10">
                          <div className="flex flex-col">
                            <span>{formatMoney(t.amount, t.currency || 'TRY').formatted}</span>
                            {t.currency !== 'TRY' && (
                              <span className="text-[9px] text-rose-400/50 mt-0.5">
                                {rateStr}{formatMoney(tryEquivalent, 'TRY').formatted}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-2.5 text-center align-top">
                          <div className="flex items-center justify-center gap-1">
                            <button onClick={() => openEditExpenseModal(t)} className="text-slate-500 hover:text-amber-400 transition-colors p-1" title="Gideri Düzenle (Ödeme Kaynağı, Tarih, Tutar)">
                              <Edit3 size={12} />
                            </button>
                            <button onClick={() => handleDeleteExpense(t.id)} className="text-slate-600 hover:text-rose-400 transition-colors p-1" title="Gideri İptal Et ve Parayı Geri Al">
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                  )})}
                </tbody>
                {filteredExpenses.length > 0 && (
                  <tfoot className="sticky bottom-0 bg-[#0a0f1d] z-10 border-t-2 border-slate-700/80 shadow-lg font-mono">
                    <tr className="text-slate-300">
                      <td colSpan={3} className="p-2.5 text-right font-sans font-bold text-xs text-slate-300 bg-[#0a0f1d]">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] text-slate-400 font-normal">
                            {activeFilterSummary} • {periodLabel}
                          </span>
                          <span className="font-bold text-slate-200">
                            Seçim Toplamı ({filteredExpenses.length} işlem):
                          </span>
                        </div>
                      </td>
                      <td className="p-2.5 text-right font-bold text-rose-400 text-xs sm:text-sm bg-rose-950/20 border-l border-r border-slate-800/80">
                        {formatMoney(filteredTotalTRY, 'TRY').formatted}
                      </td>
                      <td className="p-2.5 text-center bg-[#0a0f1d]"></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

          </div>
        </div>

        </div>
      </div>

      {/* ========================================================================================= */}
      {/* --- HIZLI ÖDE MODALI (KREDİ KARTI SEÇENEKLİ) --- */}
      {/* ========================================================================================= */}
      {isQuickPayModalOpen && quickPayTemplate && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200" style={{ zIndex: 99999 }}>
          <div className="bg-[#0f172a] border border-slate-800 rounded-2xl w-full max-w-lg p-6 shadow-2xl animate-in zoom-in-95 duration-200 flex flex-col max-h-[90vh] overflow-y-auto custom-scrollbar">
            
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-indigo-500/10 text-indigo-400 rounded-xl border border-indigo-500/30">
                  <Zap size={20} className="text-amber-400" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    Sabit Gider Hızlı Öde
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {quickPayTemplate.title} • {getCompanyName(quickPayTemplate.company_id)}
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setIsQuickPayModalOpen(false)}
                className="text-slate-500 hover:text-slate-300 p-1 rounded-lg"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleExecuteQuickPay} className="space-y-4 text-xs">
              
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">İşlem Tarihi *</label>
                  <input 
                    type="date" 
                    required 
                    value={quickPayDate} 
                    onChange={(e) => setQuickPayDate(e.target.value)} 
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors" 
                  />
                </div>

                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">İlgili Merkez *</label>
                  {isRestricted ? (
                    <div className="w-full bg-[#070b14] border border-slate-700/80 rounded-lg px-3 py-2 text-indigo-300 font-bold flex items-center gap-1.5 h-[38px]">
                      <Building size={13} className="text-indigo-400 shrink-0" />
                      <span className="truncate">{companies.find(c => c.id === quickPayCompanyId)?.name || 'Yetkili Şirket'}</span>
                    </div>
                  ) : (
                    <select 
                      value={quickPayCompanyId} 
                      onChange={(e) => setQuickPayCompanyId(e.target.value)} 
                      required 
                      className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors"
                    >
                      {companies.map(c => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Açıklama *</label>
                <input 
                  type="text" 
                  required 
                  value={quickPayDesc} 
                  onChange={(e) => setQuickPayDesc(e.target.value)} 
                  className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors" 
                />
              </div>

              {/* Dövizli Şablonlar İçin ₺ ile Ödeme / Döviz ile Ödeme Seçici */}
              {quickPayTemplate.currency !== 'TRY' && (
                <div className="bg-slate-900/90 p-3 rounded-xl border border-indigo-500/30 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Sabit Gider Tanımı:</span>
                    <span className="text-indigo-300 font-mono font-bold">
                      {formatMoney(quickPayTemplate.amount, quickPayTemplate.currency).formatted}
                    </span>
                  </div>
                  
                  {/* Ödeme Para Birimi Düğmesi: ₺ ile mi yoksa Dövizle mi ödenecek? */}
                  <div className="grid grid-cols-2 gap-1.5 p-1 bg-black/40 rounded-lg border border-slate-800">
                    <button
                      type="button"
                      onClick={() => handleSwitchQuickPayCurrency('TRY')}
                      className={`py-1.5 px-3 rounded-md text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 ${
                        quickPayCurrency === 'TRY'
                          ? 'bg-emerald-600 text-white shadow-md shadow-emerald-950/50'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span>₺ (TRY) Olarak Öde</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSwitchQuickPayCurrency(quickPayTemplate.currency)}
                      className={`py-1.5 px-3 rounded-md text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 ${
                        quickPayCurrency !== 'TRY'
                          ? 'bg-indigo-600 text-white shadow-md shadow-indigo-950/50'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span>{quickPayTemplate.currency} Olarak Öde</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-[10px] text-slate-400 mb-1">
                    {quickPayCurrency === 'TRY' ? 'Ödenecek Tutar (₺)' : `Ödenecek Tutar (${quickPayCurrency})`} *
                  </label>
                  <input 
                    type="number" 
                    step="0.01" 
                    required 
                    placeholder="0.00" 
                    value={quickPayAmount} 
                    onChange={(e) => handleQuickPayAmountChange(e.target.value)} 
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-rose-400 font-mono font-bold text-base focus:outline-none focus:border-indigo-500 transition-colors" 
                  />
                </div>

                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Para Birimi</label>
                  <select 
                    value={quickPayCurrency} 
                    onChange={(e) => handleSwitchQuickPayCurrency(e.target.value as any)} 
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors"
                  >
                    <option value="TRY">TRY (₺)</option>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                  </select>
                </div>
              </div>

              {(quickPayCurrency !== 'TRY' || quickPayTemplate.currency !== 'TRY') && (
                <div className="p-3 bg-slate-900/60 border border-slate-800 rounded-xl space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <label className="text-[10px] text-slate-400">
                      Döviz Kuru ({quickPayTemplate.currency !== 'TRY' ? quickPayTemplate.currency : quickPayCurrency} / TRY)
                    </label>
                    <span className="text-[10px] text-slate-500">
                      Güncel MB: {quickPayTemplate.currency === 'EUR' || quickPayCurrency === 'EUR' ? rates.EUR : rates.USD} ₺
                    </span>
                  </div>
                  <input 
                    type="number" 
                    step="0.0001" 
                    required 
                    value={quickPayExchangeRate} 
                    onChange={(e) => handleQuickPayRateChange(e.target.value)} 
                    className="w-full bg-[#070b14] text-rose-300 border border-rose-500/30 rounded-lg px-3 py-2 text-xs font-mono focus:outline-none focus:border-rose-400 transition-colors" 
                  />
                  {quickPayCurrency === 'TRY' && quickPayTemplate.currency !== 'TRY' && (
                    <p className="text-[10px] text-emerald-400/90 flex items-center gap-1">
                      <Sparkles size={11} /> 
                      {quickPayTemplate.amount} {quickPayTemplate.currency} × {quickPayExchangeRate} ₺ = <strong>{quickPayAmount} ₺</strong>
                    </p>
                  )}
                </div>
              )}

              {/* ÖDEME KAYNAĞI SEÇİMİ (KREDİ KARTI SEÇENEKLİ) */}
              <div className="pt-2 border-t border-slate-800">
                <label className="block text-[10px] font-bold text-slate-300 uppercase tracking-wide mb-2 flex items-center justify-between">
                  <span>Ödeme Kaynağı Türü:</span>
                  <span className="text-[10px] font-normal text-amber-400">Kredi Kartı / Banka / Kasa</span>
                </label>

                {/* 3'lü Segment Seçici */}
                <div className="grid grid-cols-3 gap-2 mb-3">
                  <button
                    type="button"
                    onClick={() => {
                      setQuickPaySourceType('card')
                      if (cards.length > 0 && !cards.some(c => c.id === quickPaySourceId)) {
                        setQuickPaySourceId(cards[0].id)
                      }
                    }}
                    className={`py-2 px-3 rounded-xl border flex flex-col items-center gap-1 transition-all ${quickPaySourceType === 'card' ? 'bg-amber-950/40 border-amber-500/60 text-amber-300 shadow-md shadow-amber-950/30' : 'bg-[#070b14] border-slate-800 text-slate-400 hover:border-slate-700'}`}
                  >
                    <CreditCard size={18} className={quickPaySourceType === 'card' ? 'text-amber-400' : 'text-slate-500'} />
                    <span className="text-[11px] font-bold">Kredi Kartı</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setQuickPaySourceType('bank')
                      if (banks.length > 0 && !banks.some(b => b.id === quickPaySourceId)) {
                        setQuickPaySourceId(banks[0].id)
                      }
                    }}
                    className={`py-2 px-3 rounded-xl border flex flex-col items-center gap-1 transition-all ${quickPaySourceType === 'bank' ? 'bg-blue-950/40 border-blue-500/60 text-blue-300 shadow-md shadow-blue-950/30' : 'bg-[#070b14] border-slate-800 text-slate-400 hover:border-slate-700'}`}
                  >
                    <Landmark size={18} className={quickPaySourceType === 'bank' ? 'text-blue-400' : 'text-slate-500'} />
                    <span className="text-[11px] font-bold">Banka Hesabı</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setQuickPaySourceType('cash')
                      if (cashes.length > 0 && !cashes.some(c => c.id === quickPaySourceId)) {
                        setQuickPaySourceId(cashes[0].id)
                      }
                    }}
                    className={`py-2 px-3 rounded-xl border flex flex-col items-center gap-1 transition-all ${quickPaySourceType === 'cash' ? 'bg-emerald-950/40 border-emerald-500/60 text-emerald-300 shadow-md shadow-emerald-950/30' : 'bg-[#070b14] border-slate-800 text-slate-400 hover:border-slate-700'}`}
                  >
                    <Wallet size={18} className={quickPaySourceType === 'cash' ? 'text-emerald-400' : 'text-slate-500'} />
                    <span className="text-[11px] font-bold">Nakit Kasa</span>
                  </button>
                </div>

                {/* Seçili Türe Göre Hesap / Kart Listesi */}
                <div>
                  {quickPaySourceType === 'card' && (
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">Ödemenin Çekileceği Kredi Kartı *</label>
                      {qpCards.length === 0 ? (
                        <div className="p-3 bg-rose-950/20 border border-rose-500/30 rounded-lg text-rose-300 text-[11px]">
                          Bu merkeze bağlı kayıtlı kredi kartı bulunamadı.
                        </div>
                      ) : (
                        <select
                          required
                          value={quickPaySourceId}
                          onChange={(e) => setQuickPaySourceId(e.target.value)}
                          className="w-full bg-[#070b14] border border-amber-500/40 rounded-lg px-3 py-2 text-white font-medium focus:outline-none focus:border-amber-400 transition-colors"
                        >
                          {qpCards.map(c => (
                            <option key={c.id} value={c.id}>
                              💳 {c.name} — Güncel Borç: {formatMoney(c.current_debt, 'TRY').formatted}
                            </option>
                          ))}
                        </select>
                      )}
                      <p className="text-[10px] text-amber-400/80 mt-1.5 flex items-center gap-1">
                        <AlertCircle size={12} /> Kart ekstresine "Gider Ödemesi" olarak işlenecek ve kart borcu artırılacaktır.
                      </p>
                    </div>
                  )}

                  {quickPaySourceType === 'bank' && (
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">Ödemenin Yapılacağı Banka Hesabı *</label>
                      {qpBanks.length === 0 ? (
                        <div className="p-3 bg-rose-950/20 border border-rose-500/30 rounded-lg text-rose-300 text-[11px]">
                          Bu merkeze bağlı kayıtlı banka hesabı bulunamadı.
                        </div>
                      ) : (
                        <select
                          required
                          value={quickPaySourceId}
                          onChange={(e) => setQuickPaySourceId(e.target.value)}
                          className="w-full bg-[#070b14] border border-blue-500/40 rounded-lg px-3 py-2 text-white font-medium focus:outline-none focus:border-blue-400 transition-colors"
                        >
                          {qpBanks.map(b => (
                            <option key={b.id} value={b.id}>
                              🏦 {b.bank_name} ({b.account_name}) — Bakiye: {formatMoney(b.balance, b.currency).formatted}
                            </option>
                          ))}
                        </select>
                      )}
                      <p className="text-[10px] text-blue-400/80 mt-1.5 flex items-center gap-1">
                        <AlertCircle size={12} /> Banka hareketlerine çıkış olarak işlenecek ve hesap bakiyesi düşülecektir.
                      </p>
                    </div>
                  )}

                  {quickPaySourceType === 'cash' && (
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">Ödemenin Yapılacağı Kasa *</label>
                      {qpCashes.length === 0 ? (
                        <div className="p-3 bg-rose-950/20 border border-rose-500/30 rounded-lg text-rose-300 text-[11px]">
                          Bu merkeze bağlı kayıtlı nakit kasa bulunamadı.
                        </div>
                      ) : (
                        <select
                          required
                          value={quickPaySourceId}
                          onChange={(e) => setQuickPaySourceId(e.target.value)}
                          className="w-full bg-[#070b14] border border-emerald-500/40 rounded-lg px-3 py-2 text-white font-medium focus:outline-none focus:border-emerald-400 transition-colors"
                        >
                          {qpCashes.map(c => (
                            <option key={c.id} value={c.id}>
                              💵 {c.name} — Bakiye: {formatMoney(c.balance, c.currency).formatted}
                            </option>
                          ))}
                        </select>
                      )}
                      <p className="text-[10px] text-emerald-400/80 mt-1.5 flex items-center gap-1">
                        <AlertCircle size={12} /> Kasa hareketlerine çıkış olarak işlenecek ve nakit düşülecektir.
                      </p>
                    </div>
                  )}
                </div>

                {/* Canlı Hesaptan Düşüş Özeti */}
                {quickPayDeductionInfo && quickPayDeductionInfo.amountInTry > 0 && quickPaySourceId && (
                  <div className="mt-3 p-3 bg-indigo-950/40 border border-indigo-500/30 rounded-xl flex items-center justify-between text-xs animate-in fade-in duration-150">
                    <span className="text-slate-300 flex items-center gap-1.5 font-medium">
                      <ArrowRight size={14} className="text-indigo-400" />
                      Hesaptan Düşecek Tutar:
                    </span>
                    <span className="font-mono font-bold text-emerald-400 text-sm">
                      {formatMoney(quickPayDeductionInfo.finalDeducted, quickPayDeductionInfo.currency).formatted}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2.5 mt-5 pt-4 border-t border-slate-800">
                <button 
                  type="button" 
                  onClick={() => setIsQuickPayModalOpen(false)} 
                  className="px-4 py-2 rounded-xl text-slate-400 hover:bg-slate-800 transition-colors"
                >
                  Vazgeç
                </button>
                <button 
                  type="submit" 
                  className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold px-6 py-2 rounded-xl transition-all active:scale-95 shadow-lg shadow-indigo-900/30 flex items-center gap-1.5"
                >
                  <Check size={16} /> Ödemeyi Tamamla ve Düş
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================================= */}
      {/* --- SABİT GİDER ŞABLON EKLEME / DÜZENLEME MODALI --- */}
      {/* ========================================================================================= */}
      {isTemplateModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200" style={{ zIndex: 99999 }}>
          <div className="bg-[#0f172a] border border-slate-800 rounded-2xl w-full max-w-md p-6 shadow-2xl animate-in zoom-in-95 duration-200 flex flex-col max-h-[90vh] overflow-y-auto custom-scrollbar">
            <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2">
              <RefreshCw size={16} className="text-indigo-400" /> 
              {editingTemplateId ? 'Sabit Gider Şablonunu Düzenle' : 'Yeni Sabit Gider Şablonu Tanımla'}
            </h3>

            <form onSubmit={handleSaveTemplate} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Şablon Başlığı *</label>
                <input 
                  type="text" 
                  required 
                  placeholder="Örn: Merkez Ofis Kirası, Superonline Fiber, Muhasebeci" 
                  value={tmplTitle} 
                  onChange={(e) => setTmplTitle(e.target.value)} 
                  className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors" 
                />
              </div>

              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Ait Olduğu Merkez / Şirket *</label>
                {isRestricted ? (
                  <div className="w-full bg-[#070b14] border border-slate-700/80 rounded-lg px-3 py-2 text-indigo-300 font-bold flex items-center gap-1.5 h-[38px]">
                    <Building size={13} className="text-indigo-400 shrink-0" />
                    <span className="truncate">{companies.find(c => c.id === tmplCompanyId)?.name || 'Yetkili Şirket'}</span>
                  </div>
                ) : (
                  <select 
                    value={tmplCompanyId} 
                    onChange={(e) => {
                      const newCompId = e.target.value
                      setTmplCompanyId(newCompId)
                      const { filteredCards: newCards, filteredBanks: newBanks, filteredCashes: newCashes } = getFilteredPaymentSources(newCompId)
                      if (tmplSourceType === 'card' && !newCards.some(c => c.id === tmplSourceId)) {
                        setTmplSourceId(newCards[0]?.id || '')
                      } else if (tmplSourceType === 'bank' && !newBanks.some(b => b.id === tmplSourceId)) {
                        setTmplSourceId(newBanks[0]?.id || '')
                      } else if (tmplSourceType === 'cash' && !newCashes.some(c => c.id === tmplSourceId)) {
                        setTmplSourceId(newCashes[0]?.id || '')
                      }
                    }} 
                    required 
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors"
                  >
                    <option value="">Merkez Seçin...</option>
                    <optgroup label="Ticari Şirketler">
                      {companies.filter(c => !c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </optgroup>
                    <optgroup label="Şahsi / Ev Merkezleri">
                      {companies.filter(c => c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </optgroup>
                  </select>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Kategori</label>
                  <select 
                    value={tmplCategoryId} 
                    onChange={(e) => setTmplCategoryId(e.target.value)} 
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors"
                  >
                    <option value="">Kategori Seçin...</option>
                    {categories.map(c => <option key={c.id} value={c.id}>{c.name} ({c.type === 'fixed' ? 'Sabit' : 'Değişken'})</option>)}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[10px] text-slate-400">Vade / Ödeme Günü</label>
                    <button
                      type="button"
                      onClick={() => setTmplDueDay(tmplDueDay === '0' ? '1' : '0')}
                      className={`text-[9px] px-1.5 py-0.5 rounded font-bold transition-all flex items-center gap-1 ${
                        tmplDueDay === '0' 
                          ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-900/40' 
                          : 'bg-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {tmplDueDay === '0' ? '✓ Ay Sonu Seçili' : '⚡ Her Ay Sonu'}
                    </button>
                  </div>
                  <select 
                    value={tmplDueDay} 
                    onChange={(e) => setTmplDueDay(e.target.value)} 
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors text-xs font-mono"
                  >
                    <option value="0" className="text-indigo-400 font-bold bg-[#0d1322]">
                      ⭐ Her Ay Sonu (Ayına göre 28, 29, 30 veya 31)
                    </option>
                    <optgroup label="Ayın Belirli Bir Günü" className="bg-[#0d1322] text-slate-400 font-bold">
                      {Array.from({ length: 31 }, (_, i) => i + 1).map(day => (
                        <option key={day} value={day.toString()} className="text-white font-normal">
                          Her ayın {day}. günü
                        </option>
                      ))}
                    </optgroup>
                  </select>
                  {tmplDueDay === '0' && (
                    <p className="text-[9px] text-indigo-400 mt-1 flex items-center gap-1">
                      <span>ℹ️</span> Bu ay için ödeme günü <b>{lastDayOfCurrentMonth} {currentMonthName.split(' ')[0]}</b> olarak hesaplanacaktır.
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-[10px] text-slate-400 mb-1">Aylık Standart Tutar</label>
                  <input 
                    type="number" 
                    step="0.01" 
                    placeholder="0.00" 
                    value={tmplAmount} 
                    onChange={(e) => setTmplAmount(e.target.value)} 
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-rose-400 font-mono font-bold focus:outline-none focus:border-indigo-500 transition-colors" 
                  />
                </div>

                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Para Birimi</label>
                  <select 
                    value={tmplCurrency} 
                    onChange={(e) => setTmplCurrency(e.target.value as any)} 
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors"
                  >
                    <option value="TRY">TRY (₺)</option>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                  </select>
                </div>
              </div>

              {/* Varsayılan Ödeme Kaynağı */}
              <div className="pt-2 border-t border-slate-800">
                <label className="block text-[10px] text-slate-400 mb-1.5">Varsayılan Ödeme Kaynağı (Otomatik Seçim İçin)</label>
                <div className="grid grid-cols-3 gap-2 mb-2">
                  <button
                    type="button"
                    onClick={() => { setTmplSourceType('card'); setTmplSourceId(tmplCards[0]?.id || '') }}
                    className={`py-1.5 px-2 rounded-lg border text-center transition-all ${tmplSourceType === 'card' ? 'bg-amber-950/40 border-amber-500 text-amber-300 font-bold' : 'bg-[#070b14] border-slate-800 text-slate-400'}`}
                  >
                    💳 Kredi Kartı
                  </button>
                  <button
                    type="button"
                    onClick={() => { setTmplSourceType('bank'); setTmplSourceId(tmplBanks[0]?.id || '') }}
                    className={`py-1.5 px-2 rounded-lg border text-center transition-all ${tmplSourceType === 'bank' ? 'bg-blue-950/40 border-blue-500 text-blue-300 font-bold' : 'bg-[#070b14] border-slate-800 text-slate-400'}`}
                  >
                    🏦 Banka
                  </button>
                  <button
                    type="button"
                    onClick={() => { setTmplSourceType('cash'); setTmplSourceId(tmplCashes[0]?.id || '') }}
                    className={`py-1.5 px-2 rounded-lg border text-center transition-all ${tmplSourceType === 'cash' ? 'bg-emerald-950/40 border-emerald-500 text-emerald-300 font-bold' : 'bg-[#070b14] border-slate-800 text-slate-400'}`}
                  >
                    💵 Kasa
                  </button>
                </div>

                {tmplSourceType === 'card' && (
                  <select 
                    value={tmplSourceId} 
                    onChange={(e) => setTmplSourceId(e.target.value)} 
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-1.5 text-white text-xs"
                  >
                    <option value="">Kart Seçiniz...</option>
                    {tmplCards.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                )}

                {tmplSourceType === 'bank' && (
                  <select 
                    value={tmplSourceId} 
                    onChange={(e) => setTmplSourceId(e.target.value)} 
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-1.5 text-white text-xs"
                  >
                    <option value="">Banka Seçiniz...</option>
                    {tmplBanks.map(b => <option key={b.id} value={b.id}>{b.bank_name} - {b.account_name}</option>)}
                  </select>
                )}

                {tmplSourceType === 'cash' && (
                  <select 
                    value={tmplSourceId} 
                    onChange={(e) => setTmplSourceId(e.target.value)} 
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-1.5 text-white text-xs"
                  >
                    <option value="">Kasa Seçiniz...</option>
                    {tmplCashes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Takip Başlangıç Ayı (Opsiyonel)</label>
                  <input 
                    type="month" 
                    value={tmplStartMonth} 
                    onChange={(e) => setTmplStartMonth(e.target.value)} 
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-1.5 text-white focus:outline-none focus:border-indigo-500 transition-colors text-xs font-mono" 
                  />
                  <span className="text-[9px] text-slate-500">Boş bırakılırsa oluşturulduğu ay baz alınır.</span>
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Not / İban / Abone No (İsteğe Bağlı)</label>
                  <input 
                    type="text" 
                    placeholder="Örn: Hizmet No: 1029384, İban son 4 hane..." 
                    value={tmplNote} 
                    onChange={(e) => setTmplNote(e.target.value)} 
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-1.5 text-white focus:outline-none focus:border-indigo-500 transition-colors text-xs" 
                  />
                </div>
              </div>

              {/* Silinen / Yok Sayılan Tekrarlar (Varsa) */}
              {tmplSkippedMonths.length > 0 && (
                <div className="pt-2 border-t border-slate-800">
                  <label className="block text-[10px] text-slate-400 mb-1">
                    Silinmiş / Yok Sayılan Tekrarlar ({tmplSkippedMonths.length})
                  </label>
                  <div className="flex flex-wrap gap-1.5 p-2 bg-[#070b14] rounded-lg border border-slate-800">
                    {tmplSkippedMonths.map(m => {
                      const [yr, mo] = m.split('-')
                      const d = new Date(Number(yr), Number(mo) - 1, 1)
                      const label = d.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })
                      return (
                        <span key={m} className="inline-flex items-center gap-1.5 text-[10px] bg-slate-800 text-slate-300 px-2 py-0.5 rounded border border-slate-700">
                          <span>{label} (0 TL)</span>
                          <button
                            type="button"
                            onClick={() => setTmplSkippedMonths(prev => prev.filter(x => x !== m))}
                            className="text-slate-400 hover:text-rose-400 font-bold"
                            title="Geri Yükle (Takipten çıkarma iptal)"
                          >
                            ✕
                          </button>
                        </span>
                      )
                    })}
                  </div>
                  <span className="text-[9px] text-slate-500 mt-1 block">✕ butonuna basarak silinen ayı tekrar takibe alabilirsiniz.</span>
                </div>
              )}

              <div className="flex justify-end gap-2.5 mt-4 pt-3 border-t border-slate-800">
                <button type="button" onClick={() => setIsTemplateModalOpen(false)} className="px-4 py-2 rounded-xl text-slate-400 hover:bg-slate-800 transition-colors">İptal</button>
                <button type="submit" className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold px-5 py-2 rounded-xl transition-all active:scale-95 shadow-lg shadow-indigo-900/30">
                  {editingTemplateId ? 'Güncelle' : 'Şablonu Kaydet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================================= */}
      {/* --- KATEGORİ EKLEME/DÜZENLEME MODALI --- */}
      {/* ========================================================================================= */}
      {isCatModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200" style={{ zIndex: 99999 }}>
          <div className="bg-[#0f172a] border border-slate-800 rounded-xl w-full max-w-sm p-5 shadow-2xl animate-in zoom-in-95 duration-200">
            <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2">
              <Tags size={16} className="text-rose-500" /> 
              {editingCatId ? 'Kategoriyi Düzenle' : 'Yeni Gider Kategorisi'}
            </h3>
            <form onSubmit={handleSaveCategory} className="space-y-3.5 text-[11px]">
              <div>
                <label className="block text-slate-400 mb-1">Kategori Türü *</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setNewCatType('fixed')}
                    className={`py-2 px-3 rounded-lg border text-left flex flex-col gap-0.5 transition-all ${newCatType === 'fixed' ? 'bg-indigo-950/70 border-indigo-500 text-white' : 'bg-[#070b14] border-slate-800 text-slate-400 hover:border-slate-700'}`}
                  >
                    <span className="font-bold flex items-center gap-1 text-indigo-300"><RefreshCw size={11} /> Sabit Gider</span>
                    <span className="text-[9px] text-slate-500">Kira, aidat, fatura vb.</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewCatType('variable')}
                    className={`py-2 px-3 rounded-lg border text-left flex flex-col gap-0.5 transition-all ${newCatType === 'variable' ? 'bg-amber-950/70 border-amber-500 text-white' : 'bg-[#070b14] border-slate-800 text-slate-400 hover:border-slate-700'}`}
                  >
                    <span className="font-bold flex items-center gap-1 text-amber-300"><Zap size={11} /> Değişken</span>
                    <span className="text-[9px] text-slate-500">Yemek, kargo, sarf vb.</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Ait Olduğu Merkez *</label>
                {isRestricted ? (
                  <div className="w-full bg-[#070b14] border border-slate-700/80 rounded-lg px-3 py-2 text-indigo-300 font-bold flex items-center gap-1.5 h-[34px]">
                    <Building size={13} className="text-indigo-400 shrink-0" />
                    <span className="truncate">{companies.find(c => c.id === profile?.allowed_companies?.[0])?.name || 'Yetkili Şirket'}</span>
                  </div>
                ) : (
                  <select 
                    value={newCatCompanyId} 
                    onChange={(e) => setNewCatCompanyId(e.target.value)} 
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-1.5 text-white text-xs focus:outline-none focus:border-rose-500 transition-colors"
                  >
                    <option value="">Tüm Merkezler (Ortak Kategori)</option>
                    {companies.map(c => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Kategori Adı *</label>
                <input 
                  type="text" 
                  required 
                  placeholder="Örn: Araç Bakım & Akaryakıt" 
                  value={newCatName} 
                  onChange={(e) => setNewCatName(e.target.value)} 
                  className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-rose-500 transition-colors" 
                />
              </div>

              <div className="flex justify-end gap-2 mt-4 pt-3 border-t border-slate-800">
                <button type="button" onClick={() => setIsCatModalOpen(false)} className="px-4 py-1.5 rounded-lg text-slate-400 hover:bg-slate-800 transition-colors">İptal</button>
                <button type="submit" className="bg-rose-600 hover:bg-rose-700 text-white px-5 py-1.5 rounded-lg font-medium transition-all active:scale-95 shadow-lg shadow-rose-900/20">
                  {editingCatId ? 'Güncelle' : 'Oluştur'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- GİDER DÜZENLEME MODALI --- */}
      {isEditExpModalOpen && editingExpense && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200" style={{ zIndex: 99999 }}>
          <div className="bg-[#0f172a] border border-slate-800 rounded-2xl w-full max-w-md p-6 shadow-2xl animate-in zoom-in-95 duration-200 flex flex-col max-h-[90vh] overflow-y-auto custom-scrollbar">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Edit3 size={16} className="text-amber-400" />
                Gider Kaydını Düzenle
              </h3>
              <button onClick={() => setIsEditExpModalOpen(false)} className="text-slate-500 hover:text-white p-1">
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleUpdateExpense} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Tarih *</label>
                  <input
                    type="date"
                    required
                    value={editTxDate}
                    onChange={(e) => setEditTxDate(e.target.value)}
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">İlgili Merkez *</label>
                  <select
                    required
                    value={editTxCompanyId}
                    onChange={(e) => setEditTxCompanyId(e.target.value)}
                    disabled={isRestricted && companies.length === 1}
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-amber-500"
                  >
                    <option value="">Merkez Seç...</option>
                    <optgroup label="Ticari Şirketler">
                      {companies.filter(c => !c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </optgroup>
                    {!isRestricted && (
                      <optgroup label="Şahsi / Ev Merkezleri">
                        {companies.filter(c => c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </optgroup>
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Kategori *</label>
                <select
                  required
                  value={editTxCategoryId}
                  onChange={(e) => setEditTxCategoryId(e.target.value)}
                  className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-amber-500"
                >
                  <option value="">Kategori Seç...</option>
                  <optgroup label="🔄 Sabit Giderler">
                    {categories.filter(c => c.type === 'fixed' && (!isRestricted || !c.company_id || profile?.allowed_companies?.includes(c.company_id))).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </optgroup>
                  <optgroup label="⚡ Değişken Giderler">
                    {categories.filter(c => c.type === 'variable' && (!isRestricted || !c.company_id || profile?.allowed_companies?.includes(c.company_id))).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </optgroup>
                </select>
              </div>

              <div>
                <label className="block text-[10px] text-amber-400 font-bold mb-1">Ödeme Kaynağı (Kredi Kartı / Banka / Kasa) *</label>
                <select
                  required
                  value={editPaymentSource}
                  onChange={(e) => setEditPaymentSource(e.target.value)}
                  className="w-full bg-[#070b14] border border-amber-500/50 rounded-lg px-3 py-2 text-white font-medium focus:outline-none focus:border-amber-400"
                >
                  <option value="">Ödeme Kaynağı Seçiniz...</option>
                  {editCards.length > 0 && (
                    <optgroup label="💳 Kredi Kartları">
                      {editCards.map(c => {
                        const isOtherComp = c.company_id && editTxCompanyId && c.company_id !== editTxCompanyId
                        const compTag = isOtherComp ? ` [${getCompanyName(c.company_id)} - Mahsuplu]` : ''
                        return (
                          <option key={`card|${c.id}`} value={`card|${c.id}`}>
                            {c.name}{compTag} (Borç: {formatMoney(c.current_debt, 'TRY').formatted})
                          </option>
                        )
                      })}
                    </optgroup>
                  )}
                  {editBanks.length > 0 && (
                    <optgroup label="🏦 Bankalar">
                      {editBanks.map(b => <option key={`bank|${b.id}`} value={`bank|${b.id}`}>{b.bank_name} - {b.account_name} (Bakiye: {formatMoney(b.balance, b.currency).formatted})</option>)}
                    </optgroup>
                  )}
                  {editCashes.length > 0 && (
                    <optgroup label="💵 Nakit Kasalar">
                      {editCashes.map(c => <option key={`cash|${c.id}`} value={`cash|${c.id}`}>{c.name} (Bakiye: {formatMoney(c.balance, c.currency).formatted})</option>)}
                    </optgroup>
                  )}
                </select>
                <p className="text-[10px] text-slate-400 mt-1">
                  💡 Ödeme kaynağı değiştirildiğinde eski hesaptan düşülen tutar otomatik iade edilir ve yeni seçilen hesaba/karta işlenir.
                </p>
              </div>

              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Açıklama *</label>
                <input
                  type="text"
                  required
                  value={editTxDesc}
                  onChange={(e) => setEditTxDesc(e.target.value)}
                  className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className={editTxCurrency !== 'TRY' ? 'col-span-1' : 'col-span-2'}>
                  <label className="block text-[10px] text-slate-400 mb-1">Tutar *</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={editTxAmount}
                    onChange={(e) => setEditTxAmount(e.target.value)}
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-rose-400 font-bold font-mono focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Döviz</label>
                  <select
                    value={editTxCurrency}
                    onChange={(e) => setEditTxCurrency(e.target.value as any)}
                    className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-amber-500"
                  >
                    <option value="TRY">TRY (₺)</option>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                  </select>
                </div>
                {editTxCurrency !== 'TRY' && (
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Kur</label>
                    <input
                      type="number"
                      step="0.0001"
                      required
                      value={editTxExchangeRate}
                      onChange={(e) => setEditTxExchangeRate(e.target.value)}
                      className="w-full bg-[#070b14] border border-rose-500/40 rounded-lg px-3 py-2 text-rose-300 font-mono focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 mt-4 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsEditExpModalOpen(false)}
                  disabled={isEditSubmitting}
                  className="px-4 py-2 rounded-xl text-slate-400 hover:bg-slate-800 transition-colors"
                >
                  Vazgeç
                </button>
                <button
                  type="submit"
                  disabled={isEditSubmitting}
                  className="bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-bold px-5 py-2 rounded-xl transition-all active:scale-95 shadow-lg shadow-amber-900/30"
                >
                  {isEditSubmitting ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- ÖZEL ONAY MODALI --- */}
      {confirmDialog.isOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200" style={{ zIndex: 999999 }}>
          <div className="bg-[#0f172a] border border-slate-800 rounded-2xl w-full max-w-sm p-6 shadow-2xl animate-in zoom-in-95 duration-200 text-center">
            <div className={`mx-auto flex items-center justify-center h-14 w-14 rounded-full mb-5 ${confirmDialog.isDanger ? 'bg-rose-500/10 text-rose-400' : 'bg-indigo-500/10 text-indigo-400'}`}>
              {confirmDialog.isDanger ? <AlertTriangle size={28} /> : <RefreshCw size={28} />}
            </div>
            <h3 className="text-lg font-bold text-white mb-2">{confirmDialog.title}</h3>
            <p className="text-[11px] text-slate-400 mb-6 leading-relaxed px-2">{confirmDialog.message}</p>
            <div className="flex gap-3 w-full">
              <button onClick={() => setConfirmDialog(prev => ({ ...prev, isOpen: false }))} className="flex-1 px-4 py-2.5 rounded-xl text-slate-300 bg-slate-800 hover:bg-slate-700 font-medium transition-colors text-xs">
                {confirmDialog.cancelText}
              </button>
              <button onClick={confirmDialog.onConfirm} className={`flex-1 px-4 py-2.5 rounded-xl text-white font-bold transition-all active:scale-95 text-xs shadow-lg ${confirmDialog.isDanger ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-900/20' : 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-900/20'}`}>
                {confirmDialog.confirmText}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ORTAK KART MAHSUP VİRMAN MODALI */}
      {settleModalOpen && settlingExpense && (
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
                <span className="truncate max-w-[260px]">{settlingExpense.title}</span>
                <span className="font-mono text-sm">{formatMoney(settlingExpense.amount, settlingExpense.currency).formatted}</span>
              </div>
              <div className="text-[11px] text-amber-400/80">
                Bu tutar ortak/merkez kredi kartı (<span className="text-white font-semibold">{settlingExpense.cardName}</span>) ile ödenmiştir. 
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
                      const c = cashes.filter(x => x.company_id === settlingExpense.companyId)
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
                      const b = banks.filter(x => x.company_id === settlingExpense.companyId)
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
                      .filter(c => c.company_id === settlingExpense.companyId)
                      .map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name} (Bakiye: {formatMoney(c.balance, c.currency).formatted})
                        </option>
                      ))
                  ) : (
                    banks
                      .filter(b => b.company_id === settlingExpense.companyId)
                      .map(b => (
                        <option key={b.id} value={b.id}>
                          {b.bank_name} - {b.account_name} (Bakiye: {formatMoney(b.balance, b.currency).formatted})
                        </option>
                      ))
                  )}
                </select>
                {((settleSourceType === 'cash' && cashes.filter(c => c.company_id === settlingExpense.companyId).length === 0) ||
                  (settleSourceType === 'bank' && banks.filter(b => b.company_id === settlingExpense.companyId).length === 0)) && (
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

      {/* Global CSS Animasyon Desteği */}
      <style jsx global>{`
        @keyframes fadeInUp {
          from {
            opacity: 0;
            transform: translateY(15px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        @keyframes fadeInDown {
          from {
            opacity: 0;
            transform: translateY(-15px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        @keyframes fadeSlideRight {
          from {
            opacity: 0;
            transform: translateX(-15px);
          }
          to {
            opacity: 1;
            transform: translateX(0);
          }
        }
      `}</style>
    </div>
  )
}