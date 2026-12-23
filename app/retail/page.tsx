'use client'

import { useState, useEffect, useRef, useMemo } from 'react'
import { Calendar, ChevronLeft, ChevronRight, ChevronDown, Plus, Save, Wallet, CreditCard, Eye, EyeOff, Landmark, X, Trash2, StickyNote, Loader2, AlertTriangle, Settings, ArrowRightLeft, Package, Search, Wrench, ExternalLink, RotateCcw, CheckCircle2, TrendingUp, Percent, ArrowDownLeft } from 'lucide-react'
import { formatMoney } from '@/lib/utils'
import { recalculateAbsoluteStock as recalculateStockLedger, recalculateAbsoluteSupplierBalance as recalculateSupplierLedger } from '@/lib/stock-ledger'
import { supabase } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetch-all'
import { barcodeContains, matchesBarcodeExactly, normalizeBarcode } from '@/lib/barcode'
import { logActivity } from '@/lib/audit'
import { useAuth } from '@/lib/auth-context'
import { externalExpenseCells } from './externalExpenseCells'
import { formatHintAmount, retailPriceHint, retailPriceHintText } from '@/lib/retail-price-hint'
import toast, { Toaster } from 'react-hot-toast'

const CATEGORIES = [
  { id: 'aksesuar', name: 'Aksesuar & Sarf Malzeme', color: 'bg-emerald-600' },
  { id: 'oyun_prog', name: 'Oyun & Prog Yükleme', color: 'bg-teal-600' },
  { id: 'dvd_harici', name: 'DVD & Hariciye (Film, müzik, oyun, prg vs.)', color: 'bg-emerald-600' },
  { id: 'orjinal', name: 'Orjinal Film & Oyun', color: 'bg-teal-600' },
  { id: 'diger', name: 'Diğer', color: 'bg-emerald-600' },
  { id: 'servis', name: 'Servis', color: 'bg-teal-600' }
]

const EXPENSE_CATEGORY_ID = 'gider'
const INITIAL_ROWS_PER_CATEGORY = 1

type Company = { id: string; name: string; is_personal: boolean }

type RetailRow = {
  id: string;
  categoryId: string;
  description: string;
  stockId?: string | null;
  supplierId?: string | null;
  quantity: string;
  cost: string;
  cash: string;
  card: string;
  transferId?: string | null;
  isExternalExpense?: boolean;
  bankAmount?: string;
}

type Supplier = {
  id: string;
  company_name: string;
}

type BankTransfer = {
  id: string;
  type: 'to_bank' | 'from_bank';
  bankId: string;
  amount: number;
  description: string;
  isNew?: boolean; 
}

type BankAccount = { id: string; bank_name: string; account_name: string; currency: string; company_id?: string | null }
type CashRegister = { id: string; name: string; currency: string; company_id?: string | null }
type Warehouse = { id: string; name: string; company_id?: string | null }
type RawStock = { id: string; name: string; sku: string; barcode?: string | null; quantity: number; unit_price: number; retail_price?: number | null; vat_rate: number; currency: string; warehouse_id: string }
type CardDetail = { id: string; name: string; current_debt: number; card_limit: number; company_id: string | null }

type DeliveredTicketSummary = {
  id: string;
  ticket_no: string;
  customer_name: string;
  brand_model: string;
  total_cost: number;
  parts_cost?: number;
  payment_method: string | null;
  payment_status: string;
  delivered_at: string | null;
}

type ExternalCashInflow = {
  id: string;
  description: string;
  amount: number;
  transfer_id: string | null;
  tx_date: string;
}

// Kasalar / Bankalar sayfasından yapılan hesaplar arası virman (mağaza gün sonu transferleri POS- ile başlar, hariç).
// Gider değildir, kârı etkilemez; yalnızca mağaza kasasının nakit seyrini değiştirir.
type CashRegisterTransfer = {
  id: string;
  description: string;
  counterparty: string;
  transferId: string;
  amount: number;
  direction: 'in' | 'out';
}

const isCashRegisterTransferTx = (tx: { transfer_id?: string | null; is_transfer?: boolean | null }) =>
  !!tx.is_transfer && !(tx.transfer_id || '').startsWith('POS-')

const isExternalCashInflowTx = (tx: { transfer_id?: string | null; is_transfer?: boolean | null; description?: string | null }) => {
  const trf = tx.transfer_id || '';
  const desc = tx.description || '';
  if (trf.startsWith('POS-')) return false;
  if (tx.is_transfer) return false;
  if (desc === 'Açılış Bakiyesi / Devir') return false;
  if (desc.startsWith('Teknik Servis Tahsilatı:')) return false;
  return true;
}

type PosSettings = {
  targetCashId: string;
  targetBankId: string;
  companyId: string;
  targetWarehouseId: string;
  targetCreditCardId: string; 
}

const parseValue = (value: string | number | undefined | null) => {
  if (!value) return 0
  if (typeof value === 'number') return value
  
  let parsedValue = 0
  if (value.includes('.') && !value.includes(',')) {
    const dotIndex = value.lastIndexOf('.')
    const rightPartLength = value.length - 1 - dotIndex
    if (rightPartLength === 3 && (value.match(/\./g) || []).length === 1) {
      parsedValue = parseFloat(value.replace(/\./g, ''))
    } else {
      parsedValue = parseFloat(value)
    }
  } else {
    parsedValue = parseFloat(value.replace(/\./g, '').replace(',', '.'))
  }
  return isNaN(parsedValue) ? 0 : parsedValue
}

const formatValue = (num: number) => {
  if (!num || num === 0) return ''
  return num.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export default function RetailPOSPage() {
  const { profile, isAdmin } = useAuth()
  const isRestricted = !isAdmin && !!profile?.allowed_companies?.length

  const [currentDate, setCurrentDate] = useState(new Date().toISOString().split('T')[0])
  const dateInputRef = useRef<HTMLInputElement>(null)
  const dataDateRef = useRef<string>(currentDate)
  
  const [isFetching, setIsFetching] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const isSavingRef = useRef<boolean>(false)
  const [isSyncing, setIsSyncing] = useState(false) 
  const [saveStatus, setSaveStatus] = useState<'idle' | 'success' | 'error'>('idle')
  
  const [isDataLoaded, setIsDataLoaded] = useState(false)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [isDraftRestored, setIsDraftRestored] = useState(false)

  const [rows, setRows] = useState<RetailRow[]>([])
  const [openingCash, setOpeningCash] = useState<string>('')
  const [isFirstDayOfSystem, setIsFirstDayOfSystem] = useState(false) 

  const [photoCash, setPhotoCash] = useState<string>('')
  const [photoCard, setPhotoCard] = useState<string>('')
  const [dailyNotes, setDailyNotes] = useState<string>('')
  const [showCost, setShowCost] = useState<Record<string, boolean>>({})
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({})

  const toggleCategoryCollapse = (catId: string) => {
    setCollapsedCategories(prev => ({
      ...prev,
      [catId]: !prev[catId]
    }))
  }

  const isCategoryCollapsed = (catId: string) => {
    return !!collapsedCategories[catId]
  }

  const isAllCollapsed = useMemo(() => {
    const allIds = [...CATEGORIES.map(c => c.id), EXPENSE_CATEGORY_ID]
    return allIds.every(id => !!collapsedCategories[id])
  }, [collapsedCategories])

  const toggleAllCategories = () => {
    const allIds = [...CATEGORIES.map(c => c.id), EXPENSE_CATEGORY_ID, 'notes', 'transfers']
    const targetState = !isAllCollapsed
    const next: Record<string, boolean> = {}
    allIds.forEach(id => {
      next[id] = targetState
    })
    setCollapsedCategories(next)
  }

  const handleAddEmptyRow = (catId: string) => {
    setHasUnsavedChanges(true)
    if (saveStatus !== 'idle') setSaveStatus('idle')
    setRows(prev => [
      ...prev,
      {
        id: `${catId}-${Date.now()}-${Math.random()}`,
        categoryId: catId,
        description: '',
        stockId: null,
        supplierId: null,
        quantity: '',
        cost: '',
        cash: '',
        card: ''
      }
    ])
  }

  const handleDeleteRow = (id: string, categoryId: string) => {
    setHasUnsavedChanges(true)
    if (saveStatus !== 'idle') setSaveStatus('idle')
    setRows(prev => {
      const catRows = prev.filter(r => r.categoryId === categoryId)
      if (catRows.length <= 1) {
        return prev.map(r => r.id === id ? {
          ...r,
          description: '',
          stockId: null,
          supplierId: null,
          quantity: '',
          cost: '',
          cash: '',
          card: ''
        } : r)
      }
      return prev.filter(r => r.id !== id)
    })
  }

  const handleDiscardDraft = async () => {
    const draftKey = `ctc_pos_draft_${currentDate}`
    localStorage.removeItem(draftKey)
    setIsDraftRestored(false)
    setHasUnsavedChanges(false)
    toast.success('Tarayıcı taslağı temizlendi, veritabanından yükleniyor...')
    await fetchDayData(currentDate)
  }

  const [companies, setCompanies] = useState<Company[]>([])
  const [activeBanks, setActiveBanks] = useState<BankAccount[]>([])
  const [activeCashes, setActiveCashes] = useState<CashRegister[]>([])
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [stocks, setStocks] = useState<RawStock[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [activeCards, setActiveCards] = useState<CardDetail[]>([]) 
  
  const [rates, setRates] = useState<{ USD: number; EUR: number }>({ USD: 34.25, EUR: 37.80 })
  const [posSettings, setPosSettings] = useState<PosSettings>({ targetCashId: '', targetBankId: '', companyId: '', targetWarehouseId: '', targetCreditCardId: '' })
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false)

  const [transfers, setTransfers] = useState<BankTransfer[]>([])
  const [deliveredTickets, setDeliveredTickets] = useState<DeliveredTicketSummary[]>([])
  const [externalCashInflows, setExternalCashInflows] = useState<ExternalCashInflow[]>([])
  const [cashRegisterTransfers, setCashRegisterTransfers] = useState<CashRegisterTransfer[]>([])
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false)
  const [transferForm, setTransferForm] = useState({ type: 'to_bank' as 'to_bank' | 'from_bank', bankId: '', amountStr: '', description: '' })

  // HIZLI İADE AL MODAL STATE
  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false)
  const [isReturnSubmitting, setIsReturnSubmitting] = useState(false)
  const [returnStockSearch, setReturnStockSearch] = useState('')
  const [isReturnStockDropdownOpen, setIsReturnStockDropdownOpen] = useState(false)
  const [returnForm, setReturnForm] = useState<{
    isStockItem: boolean;
    selectedStockId: string;
    customItemName: string;
    quantity: string;
    originalPrice: string;
    refundAmount: string;
    refundMethod: 'cash' | 'card' | 'bank';
    bankId: string;
    notes: string;
  }>({
    isStockItem: true,
    selectedStockId: '',
    customItemName: '',
    quantity: '1',
    originalPrice: '',
    refundAmount: '',
    refundMethod: 'cash',
    bankId: '',
    notes: ''
  })

  const [activeDropdownId, setActiveDropdownId] = useState<string | null>(null)

  // Mağazaya tanımlı aktif hedef depo (seçili olan, veya POS şirketinin deposu, veya 'Mağaza' adlı depo)
  const activeWarehouse = useMemo(() => {
    if (posSettings.targetWarehouseId) {
      return warehouses.find(w => w.id === posSettings.targetWarehouseId) || null
    }
    if (posSettings.companyId) {
      return warehouses.find(w => w.company_id === posSettings.companyId) || null
    }
    return warehouses.find(w => w.name.toLocaleLowerCase('tr-TR').includes('mağaza')) || warehouses[0] || null
  }, [posSettings.targetWarehouseId, posSettings.companyId, warehouses])

  // Mağazaya tanımlı depolardaki ürünler
  const storeStocks = useMemo(() => {
    if (activeWarehouse) {
      return stocks.filter(s => s.warehouse_id === activeWarehouse.id)
    }
    if (posSettings.companyId) {
      const compWhIds = warehouses.filter(w => w.company_id === posSettings.companyId).map(w => w.id)
      if (compWhIds.length > 0) return stocks.filter(s => compWhIds.includes(s.warehouse_id))
    }
    return stocks
  }, [activeWarehouse, posSettings.companyId, warehouses, stocks])

  // Hızlı O(1) stok arama haritaları (Tooltip ve ürün kodu eşleştirme için)
  const stocksById = useMemo(() => new Map(stocks.map(s => [s.id, s])), [stocks])
  const stocksByName = useMemo(() => {
    const map = new Map<string, RawStock>()
    stocks.forEach(s => {
      if (s.name) map.set(s.name.trim().toLocaleLowerCase('tr-TR'), s)
    })
    return map
  }, [stocks])

  // Hızlı İade için filtrelenmiş ürün listesi
  const filteredReturnStocks = useMemo(() => {
    if (!returnStockSearch.trim()) return storeStocks.slice(0, 40)
    const q = returnStockSearch.toLocaleLowerCase('tr-TR')
    return storeStocks.filter(s => 
      s.name.toLocaleLowerCase('tr-TR').includes(q) ||
      (s.sku && s.sku.toLocaleLowerCase('tr-TR').includes(q)) ||
      barcodeContains(s.barcode, q)
    ).slice(0, 40)
  }, [storeStocks, returnStockSearch])

  // Mağazanın bağlı olduğu şirket ID'si (Hiyerarşi: Kısıtlı Yetki -> POS Ayarı -> Kasa Şirketi -> Depo Şirketi -> İlk Ticari Şirket)
  const storeCompanyId = useMemo(() => {
    if (isRestricted && profile?.allowed_companies?.[0]) {
      return profile.allowed_companies[0]
    }
    if (posSettings.companyId) {
      return posSettings.companyId
    }
    if (posSettings.targetCashId) {
      const cash = activeCashes.find(c => c.id === posSettings.targetCashId)
      if (cash?.company_id) return cash.company_id
    }
    if (activeWarehouse?.company_id) {
      return activeWarehouse.company_id
    }
    const comm = companies.find(c => !c.is_personal)
    return comm ? comm.id : (companies[0]?.id || null)
  }, [isRestricted, profile?.allowed_companies, posSettings.companyId, posSettings.targetCashId, activeCashes, activeWarehouse, companies])

  // Bağlı şirketin adı
  const storeCompanyName = useMemo(() => {
    if (!storeCompanyId) return null
    return companies.find(c => c.id === storeCompanyId)?.name || null
  }, [storeCompanyId, companies])

  // Sadece mağaza şirketine ait banka hesapları
  const storeCompanyBanks = useMemo(() => {
    if (!storeCompanyId) return activeBanks
    const filtered = activeBanks.filter(b => b.company_id === storeCompanyId)
    if (filtered.length > 0) return filtered
    // Eğer o şirkete özel hesap henüz açılmamışsa ortak hesapları listele
    const commonBanks = activeBanks.filter(b => !b.company_id)
    return commonBanks.length > 0 ? commonBanks : activeBanks
  }, [activeBanks, storeCompanyId])

  // Transfer modalını mağaza şirketinin bankasıyla açma
  const handleOpenTransferModal = () => {
    setTransferForm(prev => {
      const isValid = storeCompanyBanks.some(b => b.id === prev.bankId)
      return {
        ...prev,
        bankId: isValid ? prev.bankId : (storeCompanyBanks[0]?.id || '')
      }
    })
    setIsTransferModalOpen(true)
  }

  // Banka listesi yüklendiğinde veya şirket değiştiğinde transfer formunu otomatik senkronize et
  useEffect(() => {
    if (storeCompanyBanks.length > 0) {
      setTransferForm(prev => {
        const isValid = storeCompanyBanks.some(b => b.id === prev.bankId)
        if (!isValid) {
          return { ...prev, bankId: storeCompanyBanks[0].id }
        }
        return prev
      })
    }
  }, [storeCompanyBanks])

  const handleOpenReturnModal = () => {
    setReturnForm({
      isStockItem: true,
      selectedStockId: '',
      customItemName: '',
      quantity: '1',
      originalPrice: '',
      refundAmount: '',
      refundMethod: 'cash',
      bankId: storeCompanyBanks[0]?.id || activeBanks[0]?.id || '',
      notes: ''
    })
    setReturnStockSearch('')
    setIsReturnStockDropdownOpen(false)
    setIsReturnModalOpen(true)
  }

  const handleOriginalPriceChange = (val: string) => {
    setReturnForm(prev => {
      const shouldSyncRefund = !prev.refundAmount || prev.refundAmount === prev.originalPrice
      return {
        ...prev,
        originalPrice: val,
        refundAmount: shouldSyncRefund ? val : prev.refundAmount
      }
    })
  }

  const handleSelectReturnStock = (stock: RawStock) => {
    setReturnForm(prev => ({
      ...prev,
      selectedStockId: stock.id,
      customItemName: stock.name
    }))
    setIsReturnStockDropdownOpen(false)
    setReturnStockSearch('')
  }

  useEffect(() => {
    async function fetchAccounts() {
      try {
        const res = await fetch('https://open.er-api.com/v6/latest/USD', { cache: 'no-store' }); 
        const data = await res.json()
        if (data && data.rates) {
          setRates({ USD: Number(data.rates.TRY.toFixed(4)), EUR: Number((data.rates.TRY / data.rates.EUR).toFixed(4)) })
        }
      } catch (err) { console.error("Kur çekilemedi, varsayılan kurlar kullanılacak."); }

      const { data: bData } = await supabase.from('bank_accounts').select('*').order('bank_name')
      if (bData) setActiveBanks(bData)

      const { data: cData } = await supabase.from('cash_registers').select('*').order('name')
      if (cData) setActiveCashes(cData)

      const { data: compData } = await supabase.from('companies').select('*').order('name')
      if (compData) setCompanies(compData)

      const { data: wData } = await supabase.from('warehouses').select('*').order('name')
      if (wData) setWarehouses(wData)

      const { data: sData } = await fetchAllRows((from, to) => supabase.from('stocks').select('id, name, sku, barcode, quantity, unit_price, retail_price, vat_rate, currency, warehouse_id').order('id').range(from, to))
      if (sData) setStocks(sData)

      const { data: cdData } = await supabase.from('credit_cards').select('*').order('name')
      if (cdData) setActiveCards(cdData)

      const { data: supData } = await supabase.from('suppliers').select('id, company_name').order('company_name')
      if (supData) setSuppliers(supData)

      let initialWhId = ''
      let initialCashId = ''
      let initialCompanyId = ''
      let initialBankId = ''
      const savedSettings = localStorage.getItem('ctc_pos_config')
      let parsedSettings: any = null
      if (savedSettings) {
        try {
          parsedSettings = JSON.parse(savedSettings)
          initialWhId = parsedSettings.targetWarehouseId || ''
          initialCashId = parsedSettings.targetCashId || ''
          initialCompanyId = parsedSettings.companyId || ''
          initialBankId = parsedSettings.targetBankId || ''
        } catch (e) {}
      }

      if (!initialWhId && wData && wData.length > 0) {
        const found = wData.find(w => w.name.toLocaleLowerCase('tr-TR').includes('mağaza')) || wData[0]
        if (found) initialWhId = found.id
      }

      if (!initialCashId && cData && cData.length > 0) {
        const found = cData.find(c => c.name.toLocaleLowerCase('tr-TR').includes('mağaza')) || cData[0]
        if (found) initialCashId = found.id
      }

      if (!initialCompanyId && compData && compData.length > 0) {
        const mCash = cData?.find(c => c.name.toLocaleLowerCase('tr-TR').includes('mağaza'))
        const mWh = wData?.find(w => w.name.toLocaleLowerCase('tr-TR').includes('mağaza'))
        initialCompanyId = mCash?.company_id || mWh?.company_id || compData[0].id
      }

      if (!initialBankId && bData && bData.length > 0) {
        const compBank = initialCompanyId ? bData.find(b => b.company_id === initialCompanyId) : null
        initialBankId = compBank ? compBank.id : bData[0].id
      }

      const activeConfig: PosSettings = {
         targetCashId: initialCashId,
         targetBankId: initialBankId,
         companyId: initialCompanyId,
         targetWarehouseId: initialWhId,
         targetCreditCardId: parsedSettings?.targetCreditCardId || ''
      }
      setPosSettings(activeConfig)
      localStorage.setItem('ctc_pos_config', JSON.stringify(activeConfig))
      
      if (bData && bData.length > 0) {
        const compBank = initialCompanyId ? bData.find(b => b.company_id === initialCompanyId) : null
        setTransferForm(prev => ({ ...prev, bankId: compBank ? compBank.id : bData[0].id }))
      }
    }
    fetchAccounts()
  }, [])

  useEffect(() => {
    fetchDayData(currentDate)
  }, [currentDate])

  useEffect(() => {
    // Kaydetme/senkronizasyon sırasında, veri tam yüklenmemişken veya kaydedilmemiş değişiklik yokken ASLA taslak yazma
    if (isSavingRef.current || isSaving || isSyncing || isFetching || !isDataLoaded || !hasUnsavedChanges || currentDate !== dataDateRef.current) return
    
    const hasFilledRows = rows.some(r => r.description || parseValue(r.cost) > 0 || parseValue(r.cash) > 0 || parseValue(r.card) > 0)
    const hasData = hasFilledRows || parseValue(photoCash) > 0 || parseValue(photoCard) > 0 || dailyNotes.trim() !== '' || transfers.length > 0

    if (hasData) {
      const draftKey = `ctc_pos_draft_${currentDate}`
      const draftData = { photoCash, photoCard, dailyNotes, transfers, rows }
      localStorage.setItem(draftKey, JSON.stringify(draftData))
    }
  }, [rows, photoCash, photoCard, dailyNotes, transfers, currentDate, isDataLoaded, hasUnsavedChanges, isSaving, isSyncing, isFetching])

  useEffect(() => {
    const handleClickOutside = () => setActiveDropdownId(null);
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, []);

  const saveSettings = (e: React.FormEvent) => {
    e.preventDefault()
    localStorage.setItem('ctc_pos_config', JSON.stringify(posSettings))
    setIsSettingsModalOpen(false)
    toast.success('Mağaza ayarları başarıyla kaydedildi.')
    fetchDayData(currentDate)
  }

  async function recalculateAbsoluteSupplierBalance(supplierId: string) {
    return await recalculateSupplierLedger(supabase, supplierId, rates)
  }

  async function recalculateAbsoluteBankBalance(bankId: string) {
    const { data: txs } = await supabase.from('bank_transactions').select('amount, tx_type, status').eq('bank_account_id', bankId)
    let absoluteBal = 0
    txs?.forEach(t => { if (t.status !== 'pending') absoluteBal += t.tx_type === 'in' ? Number(t.amount) : -Number(t.amount) })
    await supabase.from('bank_accounts').update({ balance: absoluteBal }).eq('id', bankId)
  }

  async function recalculateAbsoluteStock(stockId: string) {
    return await recalculateStockLedger(supabase, stockId, rates)
  }

  const handleExecuteReturn = async () => {
    const qty = Math.max(1, parseInt(returnForm.quantity) || 1)
    const refVal = parseValue(returnForm.refundAmount)
    const origVal = parseValue(returnForm.originalPrice)
    const deductionVal = origVal > refVal ? (origVal - refVal) : 0

    if (returnForm.isStockItem && !returnForm.selectedStockId) {
      toast.error('Lütfen depodan iade alınacak bir ürün seçin!')
      return
    }
    if (!returnForm.isStockItem && !returnForm.customItemName.trim()) {
      toast.error('Lütfen iade edilen kalemin adını / açıklamasını girin!')
      return
    }
    if (refVal <= 0) {
      toast.error('Lütfen geçerli bir iade tutarı girin!')
      return
    }
    if (returnForm.refundMethod === 'bank' && !returnForm.bankId) {
      toast.error('Lütfen iadenin çıkacağı banka hesabını seçin!')
      return
    }

    setIsReturnSubmitting(true)
    try {
      const finalCompId = posSettings.companyId === '' ? (storeCompanyId || null) : posSettings.companyId
      const selectedStock = returnForm.isStockItem ? stocks.find(s => s.id === returnForm.selectedStockId) : null
      const itemName = returnForm.isStockItem ? (selectedStock?.name || 'Ürün') : returnForm.customItemName.trim()

      // 1. STOK HAREKETİ (Eğer stok kartı seçildiyse depoya giriş yapılır)
      if (returnForm.isStockItem && selectedStock) {
        const { error: stockErr } = await supabase.from('stock_transactions').insert([{
          stock_id: selectedStock.id,
          company_id: finalCompId,
          tx_date: currentDate,
          description: `Müşteri Ürün İadesi (POS-${currentDate}): ${selectedStock.name} (${qty} ad.) [İade: ${formatMoney(refVal, 'TRY').formatted}${deductionVal > 0 ? ` | Kesinti: ${formatMoney(deductionVal, 'TRY').formatted}` : ''}]`,
          tx_type: 'in',
          quantity: qty,
          unit_price: Number(selectedStock.unit_price) || 0,
          currency: selectedStock.currency || 'TRY',
          vat_rate: selectedStock.vat_rate || 0
        }])

        if (stockErr) {
          console.error("Stok İade Girişi Hatası:", stockErr)
          toast.error("Stok iade girişi yapılamadı: " + stockErr.message)
          setIsReturnSubmitting(false)
          return
        }

        await recalculateAbsoluteStock(selectedStock.id)
        setStocks(prev => prev.map(s => s.id === selectedStock.id ? { ...s, quantity: s.quantity + qty } : s))
      }

      // 2. FİNANSAL ÇIKIŞ / GİDER MASRAF ÇEKMECESİ
      const noteSuffix = deductionVal > 0 ? ` [Kesinti: ${formatMoney(deductionVal, 'TRY').formatted}]` : ''
      const customNote = returnForm.notes.trim() ? ` - ${returnForm.notes.trim()}` : ''
      const expenseDesc = `Müşteri İadesi: ${itemName} (${qty} ad.)${noteSuffix}${customNote}`

      if (returnForm.refundMethod === 'cash') {
        // Bugünün Nakit Gider & Masraf Satırına Ekle (Kasayı anında düşürür)
        setRows(prev => {
          // Eğer önceden açıklaması boş ve aynı nakit tutarına sahip bir satır varsa onu kullan;
          // yoksa açıklaması ve tutarları tamamen boş ilk satırı kullan; yoksa yeni satır ekle.
          const sameValNoDescIdx = prev.findIndex(r => r.categoryId === EXPENSE_CATEGORY_ID && !r.description.trim() && parseValue(r.cash) === refVal)
          const totallyEmptyIdx = prev.findIndex(r => r.categoryId === EXPENSE_CATEGORY_ID && !r.description.trim() && parseValue(r.cash) === 0 && parseValue(r.card) === 0)
          const targetIdx = sameValNoDescIdx !== -1 ? sameValNoDescIdx : totallyEmptyIdx

          if (targetIdx !== -1) {
            const updated = [...prev]
            updated[targetIdx] = {
              ...updated[targetIdx],
              description: expenseDesc,
              cash: formatValue(refVal),
              card: '',
              cost: formatValue(refVal),
              stockId: null,
              supplierId: null,
              quantity: String(qty)
            }
            return updated
          } else {
            return [...prev, {
              id: `gider-return-${Date.now()}`,
              categoryId: EXPENSE_CATEGORY_ID,
              description: expenseDesc,
              cash: formatValue(refVal),
              card: '',
              cost: formatValue(refVal),
              stockId: null,
              supplierId: null,
              quantity: String(qty)
            }]
          }
        })
        setHasUnsavedChanges(true)
        setSaveStatus('idle')
      } else if (returnForm.refundMethod === 'card') {
        // Bugünün Kredi Kartı Gider & Masraf Satırına Ekle
        setRows(prev => {
          const sameValNoDescIdx = prev.findIndex(r => r.categoryId === EXPENSE_CATEGORY_ID && !r.description.trim() && parseValue(r.card) === refVal)
          const totallyEmptyIdx = prev.findIndex(r => r.categoryId === EXPENSE_CATEGORY_ID && !r.description.trim() && parseValue(r.cash) === 0 && parseValue(r.card) === 0)
          const targetIdx = sameValNoDescIdx !== -1 ? sameValNoDescIdx : totallyEmptyIdx

          if (targetIdx !== -1) {
            const updated = [...prev]
            updated[targetIdx] = {
              ...updated[targetIdx],
              description: expenseDesc,
              cash: '',
              card: formatValue(refVal),
              cost: formatValue(refVal),
              stockId: null,
              supplierId: null,
              quantity: String(qty)
            }
            return updated
          } else {
            return [...prev, {
              id: `gider-return-${Date.now()}`,
              categoryId: EXPENSE_CATEGORY_ID,
              description: expenseDesc,
              cash: '',
              card: formatValue(refVal),
              cost: formatValue(refVal),
              stockId: null,
              supplierId: null,
              quantity: String(qty)
            }]
          }
        })
        setHasUnsavedChanges(true)
        setSaveStatus('idle')
      } else if (returnForm.refundMethod === 'bank') {
        // Doğrudan Banka Hesabından Çıkış Yap
        const targetCurrency = activeBanks.find(b => b.id === returnForm.bankId)?.currency || 'TRY'
        const { error: bErr } = await supabase.from('bank_transactions').insert([{
          bank_account_id: returnForm.bankId,
          company_id: finalCompId,
          tx_date: currentDate,
          description: expenseDesc,
          tx_type: 'out',
          amount: refVal,
          currency: targetCurrency,
          exchange_rate: 1,
          is_transfer: false,
          status: 'completed'
        }])
        if (bErr) throw bErr

        await recalculateAbsoluteBankBalance(returnForm.bankId)

        const bankName = activeBanks.find(b => b.id === returnForm.bankId)?.account_name || 'Banka'
        setDailyNotes(prev => {
          const line = `• [İADE] ${itemName} (${qty} ad.) - ${bankName} hesabından ${formatMoney(refVal, 'TRY').formatted} iade edildi.${deductionVal > 0 ? ` (${formatMoney(deductionVal, 'TRY').formatted} kesinti kazancı)` : ''}`
          return prev ? `${prev}\n${line}` : line
        })
        setHasUnsavedChanges(true)
        setSaveStatus('idle')
      }

      await logActivity('pos', 'create', `Müşteri İadesi: ${itemName} (${qty} ad.) - İade: ${formatMoney(refVal, 'TRY').formatted}, Kesinti: ${formatMoney(deductionVal, 'TRY').formatted}, Kaynak: ${returnForm.refundMethod}`)

      toast.success(
        `İade başarıyla kaydedildi! ${returnForm.isStockItem ? `${qty} ad. ürün depoya geri alındı.` : ''} ${returnForm.refundMethod === 'cash' ? 'Nakit iade gider çekmecesine işlendi.' : ''}`,
        { duration: 5000, icon: '↩️' }
      )

      setIsReturnModalOpen(false)
    } catch (err: any) {
      console.error("İade işlemi sırasında hata:", err)
      toast.error("İade kaydedilirken hata oluştu: " + (err.message || 'Bilinmeyen hata'))
    } finally {
      setIsReturnSubmitting(false)
    }
  }

  const getDeliveredTicketsCashForDate = async (dateStr: string) => {
    try {
      const targetDateObj = new Date(dateStr);
      const prevDate = new Date(targetDateObj.getTime() - 86400000).toISOString().split('T')[0];
      const nextDate = new Date(targetDateObj.getTime() + 86400000).toISOString().split('T')[0];

      const { data: ticketsData } = await supabase
        .from('technical_service_tickets')
        .select('total_cost, payment_method, delivered_at')
        .eq('status', 'delivered')
        .eq('payment_method', 'cash')
        .gte('delivered_at', `${prevDate}T00:00:00Z`)
        .lte('delivered_at', `${nextDate}T23:59:59Z`);

      if (!ticketsData) return 0;
      return ticketsData
        .filter(t => t.delivered_at && new Date(t.delivered_at).toLocaleDateString('en-CA') === dateStr)
        .reduce((acc, t) => acc + (Number(t.total_cost) || 0), 0);
    } catch {
      return 0;
    }
  }

  const getClosingCashForDate = async (dateStr: string) => {
    const { data: summary } = await supabase.from('pos_daily_summaries').select('*').eq('date', dateStr).single()
    const { data: txs } = await supabase.from('pos_transactions').select('*').eq('date', dateStr)
    const { data: trs } = await supabase.from('pos_bank_transfers').select('*').eq('date', dateStr)

    let cashIn = Number(summary?.photo_cash || 0)
    let cashOut = 0
    const validCategoryIds = CATEGORIES.map(c => c.id)

    txs?.forEach(tx => {
      if (tx.category_id === EXPENSE_CATEGORY_ID) {
        cashOut += Number(tx.cash || 0)
      } else if (validCategoryIds.includes(tx.category_id)) {
        cashIn += Number(tx.cash || 0)
      }
    })

    // Bağlı kasadan yapılan harici giderleri de (Tedarikçi ödemeleri, sabit giderler) hesaba kat
    try {
      const savedSettings = localStorage.getItem('ctc_pos_config');
      const parsedSettings = savedSettings ? JSON.parse(savedSettings) : {};
      let targetCashId = parsedSettings?.targetCashId || posSettings.targetCashId;
      if (!targetCashId) {
        const { data: cashes } = await supabase.from('cash_registers').select('id, name');
        const found = cashes?.find(c => c.name.toLocaleLowerCase('tr-TR').includes('mağaza')) || cashes?.[0];
        if (found) targetCashId = found.id;
      }
      if (targetCashId) {
        const { data: extTxs } = await supabase
          .from('cash_transactions')
          .select('*')
          .eq('cash_register_id', targetCashId)
          .eq('tx_date', dateStr);

        if (extTxs) {
          extTxs.forEach(ext => {
            if (ext.tx_type === 'out') {
              const trf = ext.transfer_id || '';
              const isEligible = trf.startsWith('EXP-') || (!trf.startsWith('POS-') && !ext.is_transfer);
              if (isEligible) {
                const alreadyInPos = txs?.some(t => 
                  t.category_id === EXPENSE_CATEGORY_ID && 
                  ((ext.transfer_id && t.description?.includes(ext.transfer_id)) ||
                   (ext.description && t.description?.includes(ext.description)) ||
                   Number(t.cash) === Number(ext.amount))
                );
                if (!alreadyInPos) {
                  cashOut += Number(ext.amount || 0);
                }
              }
            } else if (ext.tx_type === 'in' && isExternalCashInflowTx(ext)) {
              cashIn += Number(ext.amount || 0);
            }
            if (isCashRegisterTransferTx(ext)) {
              if (ext.tx_type === 'out') cashOut += Number(ext.amount || 0);
              else cashIn += Number(ext.amount || 0);
            }
          });
        }
      }
    } catch (e) {
      console.error('getClosingCashForDate harici gider kontrolü hatası:', e);
    }

    trs?.forEach(tr => {
      if (tr.transfer_type === 'to_bank') cashOut += Number(tr.amount || 0)
      else if (tr.transfer_type === 'from_bank') cashIn += Number(tr.amount || 0)
    })

    const srvCash = await getDeliveredTicketsCashForDate(dateStr)

    return Number(summary?.opening_cash || 0) + cashIn + srvCash - cashOut
  }

  const syncForwardBalances = async () => {
    const { data: days } = await fetchAllRows((from, to) => supabase.from('pos_daily_summaries').select('date').order('date', { ascending: true }).range(from, to))
    if (!days || days.length === 0) return

    let firstDayOpening = 0;
    const savedSettings = localStorage.getItem('ctc_pos_config');
    const parsedSettings = savedSettings ? JSON.parse(savedSettings) : {};
    let activeCashId = parsedSettings?.targetCashId || posSettings.targetCashId;
    if (!activeCashId) {
      const { data: cashes } = await supabase.from('cash_registers').select('id, name');
      const found = cashes?.find(c => c.name.toLocaleLowerCase('tr-TR').includes('mağaza')) || cashes?.[0];
      if (found) activeCashId = found.id;
    }
    
    if (activeCashId) {
      const { data: initTx } = await supabase.from('cash_transactions')
        .select('amount')
        .eq('cash_register_id', activeCashId)
        .eq('description', 'Açılış Bakiyesi / Devir')
        .limit(1).maybeSingle();
      if (initTx) firstDayOpening = Number(initTx.amount);
    } else {
      const { data: initTx } = await supabase.from('cash_transactions')
        .select('amount')
        .eq('description', 'Açılış Bakiyesi / Devir')
        .limit(1).maybeSingle();
      if (initTx) firstDayOpening = Number(initTx.amount);
    }

    await supabase.from('pos_daily_summaries').update({ opening_cash: firstDayOpening }).eq('date', days[0].date)

    let currentCarryOver = firstDayOpening;
    const validCategoryIds = CATEGORIES.map(c => c.id)

    for (let i = 0; i < days.length; i++) {
      const targetDate = days[i].date;
      
      if (i > 0) {
        await supabase.from('pos_daily_summaries').update({ opening_cash: currentCarryOver }).eq('date', targetDate)
      }

      const { data: summary } = await supabase.from('pos_daily_summaries').select('*').eq('date', targetDate).single()
      const { data: txs } = await supabase.from('pos_transactions').select('*').eq('date', targetDate)
      const { data: trs } = await supabase.from('pos_bank_transfers').select('*').eq('date', targetDate)

      let cashIn = Number(summary?.photo_cash || 0)
      let cashOut = 0
      
      txs?.forEach(tx => {
        if (tx.category_id === EXPENSE_CATEGORY_ID) cashOut += Number(tx.cash || 0)
        else if (validCategoryIds.includes(tx.category_id)) cashIn += Number(tx.cash || 0)
      })

      // Harici kasa çıkışları ve girişleri (Müşteri cari tahsilatları vb.) kontrolü
      if (activeCashId) {
        try {
          const { data: extTxs } = await supabase
            .from('cash_transactions')
            .select('*')
            .eq('cash_register_id', activeCashId)
            .eq('tx_date', targetDate);

          if (extTxs) {
            extTxs.forEach(ext => {
              if (ext.tx_type === 'out') {
                const trf = ext.transfer_id || '';
                const isEligible = trf.startsWith('EXP-') || (!trf.startsWith('POS-') && !ext.is_transfer);
                if (isEligible) {
                  const alreadyInPos = txs?.some(t => 
                    t.category_id === EXPENSE_CATEGORY_ID && 
                    ((ext.transfer_id && t.description?.includes(ext.transfer_id)) ||
                     (ext.description && t.description?.includes(ext.description)) ||
                     Number(t.cash) === Number(ext.amount))
                  );
                  if (!alreadyInPos) {
                    cashOut += Number(ext.amount || 0);
                  }
                }
              } else if (ext.tx_type === 'in' && isExternalCashInflowTx(ext)) {
                cashIn += Number(ext.amount || 0);
              }
              if (isCashRegisterTransferTx(ext)) {
                if (ext.tx_type === 'out') cashOut += Number(ext.amount || 0);
                else cashIn += Number(ext.amount || 0);
              }
            });
          }
        } catch (e) {
          console.error('syncForwardBalances harici kasa hareketi hatası:', e);
        }
      }

      trs?.forEach(tr => {
        if (tr.transfer_type === 'to_bank') cashOut += Number(tr.amount || 0)
        else if (tr.transfer_type === 'from_bank') cashIn += Number(tr.amount || 0)
      })

      const srvCash = await getDeliveredTicketsCashForDate(targetDate)

      currentCarryOver = currentCarryOver + cashIn + srvCash - cashOut
    }
  }

  const fetchDayData = async (dateStr: string) => {
    setIsFetching(true)
    setIsDataLoaded(false)
    setSaveStatus('idle')
    setIsDraftRestored(false)
    setHasUnsavedChanges(false)
    setIsFirstDayOfSystem(false)
    
    try {
      let expectedOpening = 0;
      const { data: summary } = await supabase.from('pos_daily_summaries').select('*').eq('date', dateStr).maybeSingle()

      // Bağlı kasanın açılış bakiyesi hareketini ('Açılış Bakiyesi / Devir') kontrol et
      const savedSettings = localStorage.getItem('ctc_pos_config');
      const parsedSettings = savedSettings ? JSON.parse(savedSettings) : {};
      let activeCashId = parsedSettings?.targetCashId || posSettings.targetCashId;
      if (!activeCashId) {
        const { data: cashes } = await supabase.from('cash_registers').select('id, name');
        const found = cashes?.find(c => c.name.toLocaleLowerCase('tr-TR').includes('mağaza')) || cashes?.[0];
        if (found) activeCashId = found.id;
      }

      // Günün bağlı kasadan ve Genel Giderlerden ödenen harici giderlerini (Sabit/Genel Giderler) çek
      let externalCashTxs: {
        id: string;
        transfer_id: string;
        description: string;
        amount: number;
        paymentType: 'cash' | 'card' | 'bank';
        source: 'cash_tx' | 'expense_tx';
        expenseTxId?: string;
      }[] = [];

      let activeStoreCompanyId = parsedSettings?.companyId || posSettings.companyId || storeCompanyId;
      if (!activeStoreCompanyId) {
        const { data: dbComps } = await supabase.from('companies').select('id, name, is_personal');
        const comm = dbComps?.find(c => !c.is_personal);
        if (comm) activeStoreCompanyId = comm.id;
      }

      // 1. Bağlı kasadan yapılan nakit çıkışlarını ve harici nakit tahsilatlarını (Müşteri cari tahsilatı vb.) ekle
      const dayExternalInflows: ExternalCashInflow[] = [];
      const dayRegisterTransfers: CashRegisterTransfer[] = [];
      if (activeCashId) {
        const { data: extTxs } = await supabase
          .from('cash_transactions')
          .select('*')
          .eq('cash_register_id', activeCashId)
          .eq('tx_date', dateStr);

        if (extTxs) {
          extTxs.forEach(t => {
            if (isCashRegisterTransferTx(t)) {
              dayRegisterTransfers.push({
                id: t.id,
                description: t.description || 'Hesaplar Arası Transfer',
                counterparty: '',
                transferId: t.transfer_id || '',
                amount: Number(t.amount) || 0,
                direction: t.tx_type === 'out' ? 'out' : 'in'
              });
            } else if (t.tx_type === 'out') {
              const trf = t.transfer_id || '';
              if (trf.startsWith('EXP-') || (!trf.startsWith('POS-') && !t.is_transfer)) {
                let expTxId: string | undefined = undefined;
                if (trf.startsWith('EXP-')) {
                  const sub = trf.slice(4);
                  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sub)) {
                    expTxId = sub;
                  }
                }
                const rawDesc = t.description || 'Gider Ödemesi';
                const cleanDesc = rawDesc.replace(/^Gider Ödemesi\s*(\[[^\]]*\])?\s*-\s*/, '').trim() || rawDesc;

                externalCashTxs.push({
                  id: `cash-${t.id}`,
                  transfer_id: trf || `EXP-CASH-${t.id}`,
                  description: cleanDesc,
                  amount: Number(t.amount) || 0,
                  paymentType: 'cash',
                  source: 'cash_tx',
                  expenseTxId: expTxId
                });
              }
            } else if (t.tx_type === 'in' && isExternalCashInflowTx(t)) {
              dayExternalInflows.push({
                id: t.id,
                description: t.description || 'Müşteri / Harici Tahsilat',
                amount: Number(t.amount) || 0,
                transfer_id: t.transfer_id || null,
                tx_date: t.tx_date || dateStr
              });
            }
          });
        }
      }
      setExternalCashInflows(dayExternalInflows);

      // Virmanların karşı hesabını (hangi kasa/banka) bul
      const trfIds = dayRegisterTransfers.map(t => t.transferId).filter(Boolean);
      if (trfIds.length > 0) {
        try {
          const [{ data: cashPairs }, { data: bankPairs }, { data: cashNames }, { data: bankNames }] = await Promise.all([
            supabase.from('cash_transactions').select('transfer_id, cash_register_id').in('transfer_id', trfIds).neq('cash_register_id', activeCashId),
            supabase.from('bank_transactions').select('transfer_id, bank_account_id').in('transfer_id', trfIds),
            supabase.from('cash_registers').select('id, name'),
            supabase.from('bank_accounts').select('id, bank_name'),
          ]);
          dayRegisterTransfers.forEach(item => {
            const cp = cashPairs?.find(p => p.transfer_id === item.transferId);
            const bp = bankPairs?.find(p => p.transfer_id === item.transferId);
            if (cp) item.counterparty = `${cashNames?.find(c => c.id === cp.cash_register_id)?.name || 'Kasa'} kasası`;
            else if (bp) item.counterparty = bankNames?.find(b => b.id === bp.bank_account_id)?.bank_name || 'Banka';
          });
        } catch (e) {
          console.error('Virman karşı hesap bilgisi alınamadı:', e);
        }
      }
      setCashRegisterTransfers(dayRegisterTransfers);

      // 2. Genel Giderler modülünden ödenen sabit / tekrarlayan ödemeleri çek (Kredi Kartı, Banka ve Kasa)
      try {
        const { data: recCatData } = await supabase
          .from('expense_categories')
          .select('id, name')
          .like('name', 'REC_TEMPLATE::%');

        const storeRecTemplateIds = new Set<string>();
        const storeRecTemplateTitles: string[] = [];

        recCatData?.forEach(c => {
          try {
            const parsed = JSON.parse(c.name.slice('REC_TEMPLATE::'.length));
            const tmplCompId = parsed.company_id;
            const isStore = !tmplCompId || tmplCompId === 'common' || (activeStoreCompanyId && tmplCompId === activeStoreCompanyId);
            if (isStore) {
              storeRecTemplateIds.add(c.id);
              if (parsed.title) {
                storeRecTemplateTitles.push(parsed.title.trim().toLocaleLowerCase('tr-TR'));
              }
            }
          } catch (e) {}
        });

        const { data: dayExpTxs } = await supabase
          .from('expense_transactions')
          .select('*')
          .eq('tx_date', dateStr);

        if (dayExpTxs && dayExpTxs.length > 0) {
          dayExpTxs.forEach(tx => {
            const trfId = tx.transfer_id || '';
            const isRecTrf = trfId.startsWith('EXP-REC-');
            
            let isTmplMatch = false;
            if (isRecTrf) {
              const parts = trfId.split('-');
              const tmplId = parts[2];
              if (tmplId && storeRecTemplateIds.has(tmplId)) {
                isTmplMatch = true;
              }
            }

            const descLower = (tx.description || '').toLocaleLowerCase('tr-TR');
            const isTitleMatch = storeRecTemplateTitles.some(t => descLower.includes(t));
            const isCompMatch = !tx.company_id || (activeStoreCompanyId && tx.company_id === activeStoreCompanyId);

            // 1. Bu gider zaten Step 1'de bağlı kasadan nakit çekilmiş mi?
            const isPaidFromActiveCash = tx.payment_source_type === 'cash' && activeCashId && tx.payment_source_id === activeCashId;
            const isRecurring = isRecTrf || isTmplMatch || isTitleMatch;
            // Tek seferlik mağaza giderleri: kart/banka ile ödenenler de günün gider listesinde görünür.
            // Başka kasadan nakit ödenenler alınmaz; nakit sütununa düşerse mağaza kasasını yanlış azaltır.
            const isOneOffStoreExpense = !isRecurring && isCompMatch &&
              (tx.payment_source_type === 'card' || tx.payment_source_type === 'bank' || isPaidFromActiveCash);

            if ((isRecurring && (isCompMatch || isTmplMatch)) || isOneOffStoreExpense) {

              // 2. externalCashTxs içinde zaten bu gider mevcut mu?
              const existingIdx = externalCashTxs.findIndex(e => {
                if (e.expenseTxId && e.expenseTxId === tx.id) return true;
                if (e.transfer_id && (e.transfer_id === `EXP-${tx.id}` || e.transfer_id === trfId)) return true;
                if (trfId && e.transfer_id && (e.transfer_id.includes(trfId) || trfId.includes(e.transfer_id))) return true;

                const sameAmount = Math.abs(e.amount - Number(tx.amount)) < 0.01;
                if (sameAmount) {
                  const eDesc = e.description.toLocaleLowerCase('tr-TR').trim();
                  const txDesc = descLower.trim();
                  if (eDesc === txDesc || eDesc.includes(txDesc) || txDesc.includes(eDesc)) {
                    return true;
                  }
                  if (isPaidFromActiveCash) return true;
                }
                return false;
              });

              if (existingIdx !== -1) {
                // Kayıt zaten var, açıklamayı temiz/net tut
                if (tx.description && (!externalCashTxs[existingIdx].description || externalCashTxs[existingIdx].description === 'Gider Ödemesi')) {
                  externalCashTxs[existingIdx].description = tx.description;
                }
                if (!externalCashTxs[existingIdx].expenseTxId) {
                  externalCashTxs[existingIdx].expenseTxId = tx.id;
                }
              } else if (!isPaidFromActiveCash) {
                let paymentType: 'cash' | 'card' | 'bank' = 'card';
                if (tx.payment_source_type === 'cash') paymentType = 'cash';
                else if (tx.payment_source_type === 'bank') paymentType = 'bank';
                else paymentType = 'card';

                externalCashTxs.push({
                  id: `exp-${tx.id}`,
                  transfer_id: trfId || `EXP-REC-${tx.id}`,
                  description: tx.description || 'Sabit Gider Ödemesi',
                  amount: Number(tx.amount) || 0,
                  paymentType,
                  source: 'expense_tx',
                  expenseTxId: tx.id
                });
              }
            }
          });
        }
      } catch (recErr) {
        console.error("Sabit giderleri getirme hatası:", recErr);
      }

      let cashInitAmount = 0;
      let cashInitDate = '';
      if (activeCashId) {
        const { data: initTx } = await supabase
          .from('cash_transactions')
          .select('amount, tx_date')
          .eq('cash_register_id', activeCashId)
          .eq('description', 'Açılış Bakiyesi / Devir')
          .maybeSingle();
        if (initTx) {
          cashInitAmount = Number(initTx.amount) || 0;
          cashInitDate = initTx.tx_date || '';
        }
      } else {
        const { data: initTx } = await supabase
          .from('cash_transactions')
          .select('amount, tx_date')
          .eq('description', 'Açılış Bakiyesi / Devir')
          .maybeSingle();
        if (initTx) {
          cashInitAmount = Number(initTx.amount) || 0;
          cashInitDate = initTx.tx_date || '';
        }
      }

      const { data: lastSummary } = await supabase
        .from('pos_daily_summaries')
        .select('date')
        .lt('date', dateStr)
        .order('date', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (lastSummary) {
        expectedOpening = await getClosingCashForDate(lastSummary.date);
        if (summary && Math.abs(Number(summary.opening_cash) - expectedOpening) > 0.01) {
          await supabase.from('pos_daily_summaries').update({ opening_cash: expectedOpening }).eq('date', dateStr);
        }
      } else if (summary && Number(summary.opening_cash) > 0) {
        expectedOpening = Number(summary.opening_cash);
      } else if (cashInitDate && dateStr === cashInitDate && cashInitAmount > 0) {
        expectedOpening = cashInitAmount;
      } else {
        expectedOpening = cashInitAmount;
        setIsFirstDayOfSystem(true);
      }
      
      setOpeningCash(formatValue(expectedOpening));

      // Günün Teslim Edilen Teknik Servis Fişlerini Çek (Bilgi amaçlı - Z-Raporuna dahil edilmez)
      let dayTickets: DeliveredTicketSummary[] = [];
      try {
        const targetDateObj = new Date(dateStr);
        const prevDate = new Date(targetDateObj.getTime() - 86400000).toISOString().split('T')[0];
        const nextDate = new Date(targetDateObj.getTime() + 86400000).toISOString().split('T')[0];

        const { data: ticketsData } = await supabase
          .from('technical_service_tickets')
          .select('id, ticket_no, customer_name, brand_model, total_cost, parts_cost, payment_method, payment_status, delivered_at')
          .eq('status', 'delivered')
          .gte('delivered_at', `${prevDate}T00:00:00Z`)
          .lte('delivered_at', `${nextDate}T23:59:59Z`)
          .order('delivered_at', { ascending: false });

        dayTickets = (ticketsData || []).filter(t => {
          if (!t.delivered_at) return false;
          return new Date(t.delivered_at).toLocaleDateString('en-CA') === dateStr;
        });
        setDeliveredTickets(dayTickets);
      } catch (err) {
        console.error('Teslim edilen servis fişleri yüklenemedi:', err);
        setDeliveredTickets([]);
      }

      if (summary) {
        setPhotoCash(formatValue(summary.photo_cash))
        setPhotoCard(formatValue(summary.photo_card))
        setDailyNotes(summary.daily_notes || '')
      } else {
        setPhotoCash('')
        setPhotoCard('')
        setDailyNotes('')
      }

      const { data: dbRows } = await supabase.from('pos_transactions').select('*').eq('date', dateStr)
      const { data: dbTransfers } = await supabase.from('pos_bank_transfers').select('*').eq('date', dateStr)
      const { data: daySuppTxs } = await supabase.from('supplier_transactions').select('id, supplier_id, description, amount, invoice_lines').like('description', `Mağaza Hizmet Alımı (POS-${dateStr})%`)

      const draftKey = `ctc_pos_draft_${dateStr}`
      const draftStr = localStorage.getItem(draftKey)

      if (draftStr) {
        let shouldRestoreDraft = false
        let parsedDraft: any = null
        try {
          parsedDraft = JSON.parse(draftStr)
          const draftFilledRows = (parsedDraft.rows || []).filter((r: any) => 
            (r.description && r.description.trim() !== '') || parseValue(r.cost) > 0 || parseValue(r.cash) > 0 || parseValue(r.card) > 0
          )
          const draftPhotoCash = parseValue(parsedDraft.photoCash)
          const draftPhotoCard = parseValue(parsedDraft.photoCard)
          const draftNotes = (parsedDraft.dailyNotes || '').trim()
          const draftTransfers = parsedDraft.transfers || []

          const dbPhotoCash = Number(summary?.photo_cash || 0)
          const dbPhotoCard = Number(summary?.photo_card || 0)
          const dbNotes = (summary?.daily_notes || '').trim()
          const nonFotokopiDbRows = (dbRows || []).filter(r => r.category_id !== 'fotokopi')

          const isPhotoCashDiff = Math.abs(draftPhotoCash - dbPhotoCash) > 0.01
          const isPhotoCardDiff = Math.abs(draftPhotoCard - dbPhotoCard) > 0.01
          const isNotesDiff = draftNotes !== dbNotes
          const isTransfersCountDiff = draftTransfers.length !== (dbTransfers || []).length

          // Satış satırlarını karşılaştır
          const draftSalesRows = draftFilledRows.filter((r: any) => r.categoryId !== EXPENSE_CATEGORY_ID)
          const dbSalesRows = nonFotokopiDbRows.filter(r => r.category_id !== EXPENSE_CATEGORY_ID)

          let isRowsDiff = draftSalesRows.length !== dbSalesRows.length
          if (!isRowsDiff) {
            for (const dr of draftSalesRows) {
              const match = dbSalesRows.some(d => 
                d.category_id === dr.categoryId &&
                (d.description || '').trim() === (dr.description || '').trim() &&
                Math.abs(Number(d.cash || 0) - parseValue(dr.cash)) < 0.01 &&
                Math.abs(Number(d.card || 0) - parseValue(dr.card)) < 0.01
              )
              if (!match) {
                isRowsDiff = true
                break
              }
            }
          }

          const hasAnyDraftData = draftFilledRows.length > 0 || draftPhotoCash > 0 || draftPhotoCard > 0 || !!draftNotes || draftTransfers.length > 0

          if (hasAnyDraftData && (isPhotoCashDiff || isPhotoCardDiff || isNotesDiff || isTransfersCountDiff || isRowsDiff)) {
            shouldRestoreDraft = true
          } else {
            // Taslak veritabanı ile birebir aynı (kayıt sonrası hayalet taslak), sessizce temizle
            localStorage.removeItem(draftKey)
          }
        } catch (e) {
          localStorage.removeItem(draftKey)
        }

        if (shouldRestoreDraft && parsedDraft) {
          const draft = parsedDraft
          let restoredRows: RetailRow[] = draft.rows || []

          // Silinmiş veya mükerrer harici giderleri taslak satırlarından temizle
          const beforeFilterCount = restoredRows.length
          const matchedExternalIds = new Set<string>();

          restoredRows = restoredRows.filter(r => {
            if (r.categoryId !== EXPENSE_CATEGORY_ID) return true
            const isExt = r.isExternalExpense || r.transferId?.startsWith('EXP-') || r.description?.includes('[EXP-') || r.description?.startsWith('Gider Ödemesi')
            if (!isExt) return true // Elle girilmiş yerel mağaza gideri

            // Bu satır externalCashTxs içindeki hangi harici gidere ait?
            const matchedExt = externalCashTxs.find(ext => {
              if (matchedExternalIds.has(ext.id)) return false; // Bu harici gider başka satırla zaten eşleşti, mükerrer olanı at!

              const trfMatch = (ext.transfer_id && r.transferId === ext.transfer_id) ||
                (ext.transfer_id && r.description?.includes(ext.transfer_id)) ||
                (ext.expenseTxId && (r.transferId?.includes(ext.expenseTxId) || r.description?.includes(ext.expenseTxId)));

              const sameAmount = parseValue(r.cash) === Number(ext.amount) || parseValue(r.card) === Number(ext.amount);
              const rDesc = r.description?.toLocaleLowerCase('tr-TR').trim() || '';
              const extDesc = ext.description?.toLocaleLowerCase('tr-TR').trim() || '';
              const descMatch = sameAmount && (
                rDesc === extDesc ||
                rDesc.includes(extDesc) ||
                extDesc.includes(rDesc) ||
                rDesc.replace(/^gider ödemesi\s*(\[[^\]]*\])?\s*-\s*/, '').trim() === extDesc
              );

              return trfMatch || descMatch;
            });

            if (matchedExt) {
              matchedExternalIds.add(matchedExt.id);
              Object.assign(r, externalExpenseCells(matchedExt, formatValue));
              r.transferId = matchedExt.transfer_id;
              r.isExternalExpense = true;
              return true;
            }

            // Harici gider silinmişse veya mükerrer satırsa filtrele
            return false;
          })

          if (externalCashTxs.length > 0) {
            const missingExtTxs = externalCashTxs.filter(ext => {
              return !matchedExternalIds.has(ext.id) && !restoredRows.some(r => 
                r.categoryId === EXPENSE_CATEGORY_ID && (
                  (r.transferId && r.transferId === ext.transfer_id) ||
                  (ext.transfer_id && r.description?.includes(ext.transfer_id)) ||
                  (ext.expenseTxId && (r.transferId?.includes(ext.expenseTxId) || r.description?.includes(ext.expenseTxId))) ||
                  (r.description === ext.description && (parseValue(r.cash) === Number(ext.amount) || parseValue(r.card) === Number(ext.amount)))
                )
              )
            })

            if (missingExtTxs.length > 0) {
              const newExtRows: RetailRow[] = missingExtTxs.map(ext => {
                return {
                  id: `gider-ext-${ext.id}`,
                  categoryId: EXPENSE_CATEGORY_ID,
                  stockId: null,
                  supplierId: null,
                  quantity: '1',
                  ...externalExpenseCells(ext, formatValue),
                  transferId: ext.transfer_id || `EXP-${ext.id}`,
                  isExternalExpense: true
                };
              })
              restoredRows = [...restoredRows, ...newExtRows]
            }
          }

          // Taslaktan silinen harici gider olduysa localStorage'ı güncelle
          if (restoredRows.length !== beforeFilterCount) {
            draft.rows = restoredRows
            try { localStorage.setItem(draftKey, JSON.stringify(draft)) } catch {}
          }

          // Boş satırları filtrele ve sadece dolu satırlar + 1 boş satır bırak
          let cleanedDraftRows: RetailRow[] = []
          const allCatIds = [...CATEGORIES.map(c => c.id), EXPENSE_CATEGORY_ID]
          allCatIds.forEach(catId => {
            const catRows = restoredRows.filter(r => r.categoryId === catId)
            let lastDataIdx = -1
            for (let i = catRows.length - 1; i >= 0; i--) {
              const r = catRows[i]
              if (r.description?.trim() || parseValue(r.cost) > 0 || parseValue(r.cash) > 0 || parseValue(r.card) > 0) {
                lastDataIdx = i
                break
              }
            }
            const desiredCount = Math.max(1, lastDataIdx + 2)
            if (catRows.length > 0) {
              cleanedDraftRows.push(...catRows.slice(0, desiredCount))
              for (let k = catRows.length; k < desiredCount; k++) {
                cleanedDraftRows.push({
                  id: `${catId}-draft-pad-${Date.now()}-${k}-${Math.random()}`,
                  categoryId: catId,
                  description: '',
                  stockId: null,
                  supplierId: null,
                  quantity: '',
                  cost: '',
                  cash: '',
                  card: ''
                })
              }
            } else {
              cleanedDraftRows.push({
                id: `${catId}-draft-init-${Date.now()}-${Math.random()}`,
                categoryId: catId,
                description: '',
                stockId: null,
                supplierId: null,
                quantity: '',
                cost: '',
                cash: '',
                card: ''
              })
            }
          })
          restoredRows = cleanedDraftRows

          setPhotoCash(draft.photoCash || '')
          setPhotoCard(draft.photoCard || '')
          setDailyNotes(draft.dailyNotes || '')
          setTransfers(draft.transfers || [])
          setRows(restoredRows)

          // Taslak için daraltma durumunu ayarla: İşlem görenler açık, işlem görmeyenler kapalı
          const draftActiveCatIds = new Set<string>()
          restoredRows.forEach(r => {
            if (r.description?.trim() || parseValue(r.cost) > 0 || parseValue(r.cash) > 0 || parseValue(r.card) > 0) {
              draftActiveCatIds.add(r.categoryId)
            }
          })
          if (dayTickets.length > 0) {
            draftActiveCatIds.add('servis')
          }
          const draftHasActivity = draftActiveCatIds.size > 0 || (draft.transfers && draft.transfers.length > 0) || !!draft.dailyNotes?.trim()
          const nextCollapsed: Record<string, boolean> = {}
          if (draftHasActivity) {
            CATEGORIES.forEach(c => {
              nextCollapsed[c.id] = !draftActiveCatIds.has(c.id)
            })
            nextCollapsed[EXPENSE_CATEGORY_ID] = !draftActiveCatIds.has(EXPENSE_CATEGORY_ID)
            nextCollapsed['notes'] = !draft.dailyNotes?.trim()
            nextCollapsed['transfers'] = !draft.transfers || draft.transfers.length === 0
          } else {
            CATEGORIES.forEach(c => { nextCollapsed[c.id] = false })
            nextCollapsed[EXPENSE_CATEGORY_ID] = false
            nextCollapsed['notes'] = false
            nextCollapsed['transfers'] = false
          }
          setCollapsedCategories(nextCollapsed)
          
          setIsDraftRestored(true)
          setHasUnsavedChanges(true)
          dataDateRef.current = dateStr
          setIsDataLoaded(true)
          setIsFetching(false)
          return 
        }
      }

      if (dbTransfers) {
        setTransfers(dbTransfers.map(t => ({
          id: t.id, type: t.transfer_type, bankId: t.bank_id, amount: Number(t.amount), description: t.description || '', isNew: false
        })))
      } else {
        setTransfers([])
      }

      const allCategoryIds = [...CATEGORIES.map(c => c.id), EXPENSE_CATEGORY_ID]
      let newRows: RetailRow[] = []
      const remainingSuppTxs = daySuppTxs ? [...daySuppTxs] : []

      allCategoryIds.forEach(catId => {
        if (catId === 'fotokopi') return;

        const catDbRows = (dbRows || []).filter(r => r.category_id === catId)

        if (catId === EXPENSE_CATEGORY_ID) {
          const processedExternalIds = new Set<string>();

          for (const r of catDbRows) {
            const isExt = r.description?.includes('[EXP-') || r.description?.startsWith('Gider Ödemesi')
            const matchedExt = externalCashTxs.find(ext => {
              if (processedExternalIds.has(ext.id)) return false;
              const trfMatch = (ext.transfer_id && (r.description?.includes(ext.transfer_id) || r.transferId === ext.transfer_id)) ||
                (ext.expenseTxId && (r.description?.includes(ext.expenseTxId) || r.transferId?.includes(ext.expenseTxId)));
              const sameAmount = (parseValue(r.cash) === Number(ext.amount) || parseValue(r.card) === Number(ext.amount));
              const rDesc = r.description?.toLocaleLowerCase('tr-TR').trim() || '';
              const extDesc = ext.description?.toLocaleLowerCase('tr-TR').trim() || '';
              const descMatch = sameAmount && (
                rDesc === extDesc ||
                rDesc.includes(extDesc) ||
                extDesc.includes(rDesc) ||
                rDesc.replace(/^gider ödemesi\s*(\[[^\]]*\])?\s*-\s*/, '').trim() === extDesc
              );
              return trfMatch || descMatch;
            });

            // Harici gider formatında olup kasada karşılığı kalmadıysa (Genel Giderler'den silinmişse veya mükerrerse),
            // yetim pos_transactions kaydını arka planda temizle ve UI listesine ekleme
            if (isExt && !matchedExt) {
              supabase.from('pos_transactions').delete().eq('id', r.id).then()
              continue
            }

            if (matchedExt) {
              processedExternalIds.add(matchedExt.id);
            }

            const cleanDesc = matchedExt?.description || r.description?.replace(/\s*\[EXP-[^\]]+\]/g, '').replace(/^Gider Ödemesi\s*(\[[^\]]*\])?\s*-\s*/, '').trim() || '';

            newRows.push({
              id: r.id, 
              categoryId: r.category_id, 
              description: cleanDesc, 
              stockId: null, 
              supplierId: null, 
              quantity: r.quantity ? String(r.quantity) : '1', 
              cost: (r.cost !== null && r.cost !== undefined && r.cost !== '') ? ((Number(r.cost) === 0 && (parseValue(r.cash) > 0 || parseValue(r.card) > 0)) ? '0,00' : formatValue(r.cost)) : (r.cash ? formatValue(r.cash) : (r.card ? formatValue(r.card) : '')),
              cash: formatValue(r.cash), 
              card: formatValue(r.card),
              ...(matchedExt ? externalExpenseCells(matchedExt, formatValue) : {}),
              transferId: matchedExt?.transfer_id || null,
              isExternalExpense: !!matchedExt
            });
          }

          // pos_transactions tablosunda henüz yer almayan harici giderleri ekle
          externalCashTxs.forEach(ext => {
            if (!processedExternalIds.has(ext.id)) {
              newRows.push({
                id: `gider-ext-${ext.id}`,
                categoryId: EXPENSE_CATEGORY_ID,
                stockId: null,
                supplierId: null,
                quantity: '1',
                ...externalExpenseCells(ext, formatValue),
                transferId: ext.transfer_id || `EXP-${ext.id}`,
                isExternalExpense: true
              });
            }
          });

          // Her zaman tam 1 adet yeni boş gider satırı ekle
          newRows.push({ 
            id: `${catId}-init-${Date.now()}-${Math.random()}`, categoryId: catId, description: '', stockId: null, supplierId: null, quantity: '', cost: '', cash: '', card: '' 
          });
          return;
        }

        catDbRows.forEach(r => {
          let matchedSupplierId: string | null = null
          if (remainingSuppTxs.length > 0) {
            const matchIndex = remainingSuppTxs.findIndex(st => {
              const line = Array.isArray(st.invoice_lines) && (st.invoice_lines[0] as any)
              if (line && line.category_id === catId && line.description === r.description && Number(line.cost) === Number(r.cost)) {
                return true
              }
              if (st.description === `Mağaza Hizmet Alımı (POS-${dateStr}): ${r.description}` && Number(st.amount) === Number(r.cost)) {
                return true
              }
              return false
            })
            if (matchIndex !== -1) {
              matchedSupplierId = remainingSuppTxs[matchIndex].supplier_id
              remainingSuppTxs.splice(matchIndex, 1)
            }
          }

          newRows.push({
            id: r.id, categoryId: r.category_id, description: r.description || '', 
            stockId: r.stock_id || null, supplierId: matchedSupplierId, quantity: r.quantity ? String(r.quantity) : '', 
            cost: (r.cost !== null && r.cost !== undefined && r.cost !== '') ? ((Number(r.cost) === 0 && (parseValue(r.cash) > 0 || parseValue(r.card) > 0)) ? '0,00' : formatValue(r.cost)) : '',
            cash: formatValue(r.cash), 
            card: formatValue(r.card)
          })
        })

        // Her zaman tam 1 adet yeni boş satır ekle
        newRows.push({ 
          id: `${catId}-init-${Date.now()}-${Math.random()}`, categoryId: catId, description: '', stockId: null, supplierId: null, quantity: '', cost: '', cash: '', card: '' 
        })
      })

      setRows(newRows)
      dataDateRef.current = dateStr

      // Tarih değiştiğinde o tarihte işlem görmüş kategorileri açık, işlem görmeyenleri kapalı getir
      const activeCatIds = new Set<string>()
      newRows.forEach(r => {
        if (r.description?.trim() || parseValue(r.cost) > 0 || parseValue(r.cash) > 0 || parseValue(r.card) > 0) {
          activeCatIds.add(r.categoryId)
        }
      })
      if (dayTickets.length > 0) {
        activeCatIds.add('servis')
      }

      const hasAnyActivity = activeCatIds.size > 0 || (dbTransfers && dbTransfers.length > 0) || !!summary?.daily_notes?.trim()
      const nextCollapsed: Record<string, boolean> = {}

      if (hasAnyActivity) {
        CATEGORIES.forEach(c => {
          nextCollapsed[c.id] = !activeCatIds.has(c.id)
        })
        nextCollapsed[EXPENSE_CATEGORY_ID] = !activeCatIds.has(EXPENSE_CATEGORY_ID)
        nextCollapsed['notes'] = !summary?.daily_notes?.trim()
        nextCollapsed['transfers'] = !dbTransfers || dbTransfers.length === 0
      } else {
        CATEGORIES.forEach(c => { nextCollapsed[c.id] = false })
        nextCollapsed[EXPENSE_CATEGORY_ID] = false
        nextCollapsed['notes'] = false
        nextCollapsed['transfers'] = false
      }
      setCollapsedCategories(nextCollapsed)
    } catch (error) {
      console.error("Veri çekme hatası:", error)
    } finally {
      setIsDataLoaded(true)
      setIsFetching(false)
    }
  }

  const syncPosToMainSystem = async (currentDateStr: string, filledRows: RetailRow[]) => {
    const finalCompId = posSettings.companyId === '' ? (storeCompanyId || null) : posSettings.companyId;
    
    const affectedBanks = new Set<string>();
    const affectedCashes = new Set<string>();
    const affectedStocks = new Set<string>();
    const affectedCards = new Set<string>(); // Kredi kartlarını takip etmek için eklendi
    const affectedSuppliers = new Set<string>();

    const { data: oldBankTxs } = await supabase.from('bank_transactions').select('id, bank_account_id, transfer_id, status, tx_date, amount, currency, description, company_id').like('transfer_id', `POS-%-${currentDateStr}`)
    if (oldBankTxs && oldBankTxs.length > 0) {
      for (const ot of oldBankTxs) { affectedBanks.add(ot.bank_account_id); await supabase.from('bank_transactions').delete().eq('id', ot.id) }
    }

    const { data: oldCashTxs } = await supabase.from('cash_transactions').select('id, cash_register_id').like('transfer_id', `POS-%-${currentDateStr}`)
    if (oldCashTxs && oldCashTxs.length > 0) {
      for (const ot of oldCashTxs) { affectedCashes.add(ot.cash_register_id); await supabase.from('cash_transactions').delete().eq('id', ot.id) }
    }

    const { data: oldStockTxs } = await supabase.from('stock_transactions').select('id, stock_id').like('description', `Mağaza Satışı: Z-Raporu (POS-${currentDateStr})%`)
    if (oldStockTxs && oldStockTxs.length > 0) {
      for (const ot of oldStockTxs) { affectedStocks.add(ot.stock_id); await supabase.from('stock_transactions').delete().eq('id', ot.id) }
    }

    // YENİ: Kredi Kartı Eski Ekstre Kayıtlarını Sil
    const { data: oldCardTxs } = await supabase.from('card_transactions').select('id, card_id').like('description', `Mağaza Z-Raporu: Kartlı Giderler (POS-${currentDateStr})%`)
    if (oldCardTxs && oldCardTxs.length > 0) {
      for (const ot of oldCardTxs) { affectedCards.add(ot.card_id); await supabase.from('card_transactions').delete().eq('id', ot.id) }
    }

    // YENİ: Eski Tedarikçi İşlemlerini Sil
    const { data: oldSuppTxs } = await supabase.from('supplier_transactions').select('id, supplier_id').like('description', `Mağaza Hizmet Alımı (POS-${currentDateStr})%`)
    if (oldSuppTxs && oldSuppTxs.length > 0) {
       for (const ot of oldSuppTxs) { affectedSuppliers.add(ot.supplier_id); await supabase.from('supplier_transactions').delete().eq('id', ot.id) }
    }

    if (posSettings.targetCashId) {
      affectedCashes.add(posSettings.targetCashId);
      let targetCurrency = 'TRY';
      const { data: tCash } = await supabase.from('cash_registers').select('currency').eq('id', posSettings.targetCashId).single();
      if (tCash) targetCurrency = tCash.currency || 'TRY';

      const cashInserts = [];
      if (grandTotalCash > 0) {
        cashInserts.push({ cash_register_id: posSettings.targetCashId, company_id: finalCompId, tx_date: currentDateStr, description: `Mağaza Z-Raporu: Nakit Satışlar (Ciro)`, tx_type: 'in', amount: grandTotalCash, currency: targetCurrency, exchange_rate: 1, is_transfer: false, transfer_id: `POS-Z-CASH-IN-${currentDateStr}` });
      }
      // Harici giderlerin (Giderler modülü / Sabit giderler) toplam nakit tutarını bul:
      const externalExpenseCash = filledRows
        .filter(r => r.categoryId === EXPENSE_CATEGORY_ID && (r.isExternalExpense || r.transferId?.startsWith('EXP-') || r.description?.includes('[EXP-') || r.description?.startsWith('Gider Ödemesi')))
        .reduce((acc, row) => acc + parseValue(row.cash), 0);
      
      const netPosExpenseCash = Math.max(0, expenseCash - externalExpenseCash);

      if (netPosExpenseCash > 0) {
        cashInserts.push({ cash_register_id: posSettings.targetCashId, company_id: finalCompId, tx_date: currentDateStr, description: `Mağaza Z-Raporu: Nakit Giderler`, tx_type: 'out', amount: netPosExpenseCash, currency: targetCurrency, exchange_rate: 1, is_transfer: false, transfer_id: `POS-Z-CASH-OUT-${currentDateStr}` });
      }

      transfers.forEach((trf, idx) => {
        if (trf.type === 'to_bank' || trf.type === 'from_bank') {
          cashInserts.push({ 
            cash_register_id: posSettings.targetCashId, 
            company_id: finalCompId, 
            tx_date: currentDateStr, 
            description: trf.type === 'to_bank' ? `Kasadan Bankaya Yatırılan: ${trf.description || 'Gün Sonu'}` : `Bankadan Kasaya Çekilen: ${trf.description || 'Nakit İhtiyacı'}`, 
            tx_type: trf.type === 'to_bank' ? 'out' : 'in', 
            amount: trf.amount, 
            currency: targetCurrency, 
            exchange_rate: 1, 
            is_transfer: true, 
            transfer_id: `POS-TRF-CASH-${idx}-${currentDateStr}` 
          });
        }
      });

      if (cashInserts.length > 0) await supabase.from('cash_transactions').insert(cashInserts)
    }

    const totalPosCard = grandTotalCard + deliveredTicketsCard;
    if (posSettings.targetBankId && totalPosCard > 0) {
      affectedBanks.add(posSettings.targetBankId);
      let targetCurrency = 'TRY';
      const { data: tBank } = await supabase.from('bank_accounts').select('currency').eq('id', posSettings.targetBankId).single();
      if (tBank) targetCurrency = tBank.currency || 'TRY';

      let cardDesc = 'Mağaza Z-Raporu: Kredi Kartı Satışları (Provizyon)';
      if (deliveredTicketsCard > 0 && grandTotalCard > 0) {
        cardDesc = `Mağaza & Servis Z-Raporu: Kredi Kartı Satışları (Provizyon) [Mağaza: ${formatValue(grandTotalCard)} ₺ + Servis: ${formatValue(deliveredTicketsCard)} ₺]`;
      } else if (deliveredTicketsCard > 0) {
        cardDesc = `Servis Z-Raporu: Kredi Kartı Satışları (Provizyon) [Servis: ${formatValue(deliveredTicketsCard)} ₺]`;
      }

      const existingCardTx = oldBankTxs?.find(t => t.transfer_id === `POS-Z-CARD-IN-${currentDateStr}`);
      const isAlreadyCompleted = existingCardTx?.status === 'completed';
      const txStatus = isAlreadyCompleted ? 'completed' : 'pending';
      const txDate = isAlreadyCompleted && existingCardTx?.tx_date ? existingCardTx.tx_date : currentDateStr;

      await supabase.from('bank_transactions').insert([{
        bank_account_id: posSettings.targetBankId,
        company_id: finalCompId,
        tx_date: txDate,
        description: cardDesc,
        tx_type: 'in',
        amount: totalPosCard,
        currency: targetCurrency,
        exchange_rate: 1,
        is_transfer: false,
        transfer_id: `POS-Z-CARD-IN-${currentDateStr}`,
        status: txStatus
      }]);

      if (isAlreadyCompleted) {
        const existingCommTx = oldBankTxs?.find(t => t.transfer_id === `POS-Z-CARD-COMM-${currentDateStr}`);
        if (existingCommTx) {
          await supabase.from('bank_transactions').insert([{
            bank_account_id: existingCommTx.bank_account_id,
            company_id: existingCommTx.company_id || finalCompId,
            tx_date: existingCommTx.tx_date,
            description: existingCommTx.description,
            tx_type: 'out',
            amount: existingCommTx.amount,
            currency: existingCommTx.currency || targetCurrency,
            exchange_rate: 1,
            is_transfer: false,
            transfer_id: existingCommTx.transfer_id,
            status: 'completed'
          }]);
        }
      }
    }

    for (let i = 0; i < transfers.length; i++) {
      const trf = transfers[i];
      if (!trf.bankId) continue;
      affectedBanks.add(trf.bankId);
      let targetCurrency = 'TRY';
      const { data: tBank } = await supabase.from('bank_accounts').select('currency').eq('id', trf.bankId).single();
      if (tBank) targetCurrency = tBank.currency || 'TRY';

      const isToBank = trf.type === 'to_bank';
      await supabase.from('bank_transactions').insert([{ bank_account_id: trf.bankId, company_id: finalCompId, tx_date: currentDateStr, description: `Mağaza Kasa İşlemi: ${trf.description || (isToBank ? 'Gün Sonu Yatırma' : 'Kasaya Çekim')}`, tx_type: isToBank ? 'in' : 'out', amount: trf.amount, currency: targetCurrency, exchange_rate: 1, is_transfer: true, transfer_id: `POS-TRF-BANK-${i}-${currentDateStr}`, status: 'completed' }]);
    }

    if (posSettings.targetWarehouseId || filledRows.some(r => r.stockId)) {
       const stockInserts: any[] = [];
       filledRows.forEach(r => {
          if (r.stockId && parseValue(r.quantity) > 0) {
             affectedStocks.add(r.stockId);
             
             const totalCost = parseValue(r.cost); 
             const qty = parseValue(r.quantity) || 1;
             const unitCost = totalCost > 0 ? (totalCost / qty) : 0; 

             stockInserts.push({
                stock_id: r.stockId,
                company_id: finalCompId,
                tx_date: currentDateStr,
                description: `Mağaza Satışı: Z-Raporu (POS-${currentDateStr})`,
                tx_type: 'out',
                quantity: qty,
                unit_price: unitCost,
                currency: 'TRY', 
                vat_rate: 0
             })
          }
       })
       if (stockInserts.length > 0) {
         const { error: stockErr } = await supabase.from('stock_transactions').insert(stockInserts)
         if (stockErr) console.error("Stok Düşme Hatası:", stockErr)
       }
    }

    // YENİ: Tedarikçi Borcunu Ekle
    const suppInserts: any[] = [];
    filledRows.forEach((r, rIdx) => {
        if (r.supplierId && parseValue(r.cost) > 0) {
            affectedSuppliers.add(r.supplierId);
            suppInserts.push({
                supplier_id: r.supplierId,
                company_id: finalCompId,
                tx_date: currentDateStr,
                description: `Mağaza Hizmet Alımı (POS-${currentDateStr}): ${r.description}`,
                tx_type: 'debt',
                amount: parseValue(r.cost),
                currency: 'TRY',
                exchange_rate: 1,
                invoice_lines: [{
                  pos_row_id: r.id,
                  category_id: r.categoryId,
                  description: r.description,
                  quantity: parseValue(r.quantity) || 1,
                  cost: parseValue(r.cost),
                  row_index: rIdx
                }]
            });
        }
    });
    if (suppInserts.length > 0) {
      const { error: suppErr } = await supabase.from('supplier_transactions').insert(suppInserts);
      if (suppErr) {
        console.error("Tedarikçi Borcu Ekleme Hatası:", suppErr);
        toast.error("Tedarikçi borç kaydı oluşturulurken hata: " + suppErr.message);
      }
    }

    // YENİ: KREDİ KARTI GİDERİ EKLENMESİ VE EKSTREYE İŞLENMESİ
    // Harici giderlerin (Genel Giderler modülü vb.) kart tutarını düşerek çift çekimi engelle:
    const externalExpenseCard = filledRows
      .filter(r => r.categoryId === EXPENSE_CATEGORY_ID && (r.isExternalExpense || r.transferId?.startsWith('EXP-') || r.description?.includes('[EXP-') || r.description?.startsWith('Gider Ödemesi')))
      .reduce((acc, row) => acc + parseValue(row.card), 0);
    const netPosExpenseCard = Math.max(0, expenseCard - externalExpenseCard);

    if (posSettings.targetCreditCardId && netPosExpenseCard > 0) {
      affectedCards.add(posSettings.targetCreditCardId);
      
      await supabase.from('card_transactions').insert([{ 
        card_id: posSettings.targetCreditCardId, 
        company_id: finalCompId, 
        tx_date: currentDateStr, 
        description: `Mağaza Z-Raporu: Kartlı Giderler (POS-${currentDateStr})`, 
        tx_type: 'expense',
        amount: netPosExpenseCard 
      }]);
    }

    for (const bId of Array.from(affectedBanks)) {
      const { data: txs } = await supabase.from('bank_transactions').select('amount, tx_type, status').eq('bank_account_id', bId)
      let absoluteBal = 0
      txs?.forEach(t => { if (t.status !== 'pending') absoluteBal += t.tx_type === 'in' ? Number(t.amount) : -Number(t.amount) })
      await supabase.from('bank_accounts').update({ balance: absoluteBal }).eq('id', bId)
    }

    for (const cId of Array.from(affectedCashes)) {
      const { data: txs } = await supabase.from('cash_transactions').select('amount, tx_type').eq('cash_register_id', cId)
      let absoluteBal = 0
      txs?.forEach(t => { absoluteBal += t.tx_type === 'in' ? Number(t.amount) : -Number(t.amount) })
      await supabase.from('cash_registers').update({ balance: absoluteBal }).eq('id', cId)
    }

    for (const sId of Array.from(affectedStocks)) {
      await recalculateAbsoluteStock(sId)
    }

    // YENİ: TEDARİKÇİ BAKİYE HESAPLAMASI
    for (const sId of Array.from(affectedSuppliers)) {
       await recalculateAbsoluteSupplierBalance(sId)
    }

    // YENİ: KREDİ KARTI MUTLAK BORÇ HESAPLAMASI
    for (const cId of Array.from(affectedCards)) {
      const { data: txs } = await supabase.from('card_transactions').select('amount, tx_type').eq('card_id', cId)
      let absoluteDebt = 0
      txs?.forEach(t => { 
         // 'in', 'payment', veya 'refund' (Ödeme) kart borcunu düşürür.
         // 'out', 'debt', veya 'expense' (Harcama) kart borcunu yükseltir.
         if (t.tx_type === 'in' || t.tx_type === 'payment' || t.tx_type === 'refund') {
            absoluteDebt -= Number(t.amount);
         } else {
            absoluteDebt += Number(t.amount);
         }
      })
      await supabase.from('credit_cards').update({ current_debt: absoluteDebt }).eq('id', cId)
    }
  }

  const retailRows = rows.filter(r => r.categoryId !== EXPENSE_CATEGORY_ID)
  const retailCash = retailRows.reduce((acc, row) => acc + parseValue(row.cash), 0)
  const retailCard = retailRows.reduce((acc, row) => acc + parseValue(row.card), 0)

  const deliveredTicketsTotal = deliveredTickets.reduce((acc, t) => acc + (t.payment_method === 'free' ? 0 : (Number(t.total_cost) || 0)), 0)
  const deliveredTicketsCash = deliveredTickets
    .filter(t => t.payment_method === 'cash')
    .reduce((acc, t) => acc + (Number(t.total_cost) || 0), 0)
  const deliveredTicketsCard = deliveredTickets
    .filter(t => t.payment_method === 'card')
    .reduce((acc, t) => acc + (Number(t.total_cost) || 0), 0)

  const externalCashInflowsTotal = externalCashInflows.reduce((acc, item) => acc + (Number(item.amount) || 0), 0)

  const expenseRows = rows.filter(r => r.categoryId === EXPENSE_CATEGORY_ID)
  const expenseCash = expenseRows.reduce((acc, row) => acc + parseValue(row.cash), 0)
  const expenseCard = expenseRows.reduce((acc, row) => acc + parseValue(row.card), 0)
  const expenseGrandTotal = expenseCash + expenseCard
  const expenseFilledCount = expenseRows.filter(r => r.description?.trim() || parseValue(r.cash) > 0 || parseValue(r.card) > 0).length

  const totalToBank = transfers.filter(t => t.type === 'to_bank').reduce((sum, t) => sum + t.amount, 0)
  const totalFromBank = transfers.filter(t => t.type === 'from_bank').reduce((sum, t) => sum + t.amount, 0)

  const fotoCashAmount = parseValue(photoCash)
  const fotoCardAmount = parseValue(photoCard)

  const grandTotalCash = retailCash + fotoCashAmount
  const grandTotalCard = retailCard + fotoCardAmount

  const registerTransferOut = cashRegisterTransfers.filter(t => t.direction === 'out').reduce((sum, t) => sum + t.amount, 0)
  const registerTransferIn = cashRegisterTransfers.filter(t => t.direction === 'in').reduce((sum, t) => sum + t.amount, 0)

  const calculatedKasa = parseValue(openingCash) + grandTotalCash + deliveredTicketsCash + externalCashInflowsTotal - expenseCash - totalToBank + totalFromBank - registerTransferOut + registerTransferIn

  const saveDayData = async () => {
    const externalExpenseCardCheck = rows
      .filter(r => r.categoryId === EXPENSE_CATEGORY_ID && (r.isExternalExpense || r.transferId?.startsWith('EXP-') || r.description?.includes('[EXP-') || r.description?.startsWith('Gider Ödemesi')))
      .reduce((acc, row) => acc + parseValue(row.card), 0);
    const netPosExpenseCardCheck = Math.max(0, expenseCard - externalExpenseCardCheck);

    if (netPosExpenseCardCheck > 0 && !posSettings.targetCreditCardId) {
      toast.error(
        'HATA: Kredi kartı ile mağaza masrafı girdiniz ancak Ayarlar\'dan masrafın yansıyacağı bir Kredi Kartı seçmediniz!',
        { duration: 6000, icon: '💳' }
      );
      return; 
    }

    const invalidRows = rows.filter(r => {
      if (r.categoryId === EXPENSE_CATEGORY_ID) return false;
      const hasSale = parseValue(r.cash) > 0 || parseValue(r.card) > 0;
      if (!hasSale) return false;

      // Servis ve Oyun & Program kategorileri işçilik/hizmet olduğu için maliyeti boş bırakılsa dahi 0 TL kabul edilir
      const isServiceOrProgram = r.categoryId === 'servis' || r.categoryId === 'oyun_prog';
      
      const isCostEmpty = r.cost === undefined || r.cost === null || r.cost.trim() === '';
      if (isCostEmpty) {
        return !isServiceOrProgram; // Servis/Oyun için geçerli, diğer ürünlerde maliyet zorunlu
      }
      
      // 0 veya pozitif bir maliyet girilmişse geçerlidir
      const parsedCost = parseValue(r.cost);
      return isNaN(parsedCost) || parsedCost < 0;
    });

    if (invalidRows.length > 0) {
      toast.error(
        'HATA: Günü kaydedemezsiniz! Satış girdiğiniz ürünlerin Maliyet kutucukları boş bırakılamaz. (Maliyetsiz işlemler için 0 yazabilirsiniz)',
        { duration: 6000, icon: '⚠️' }
      );
      return; 
    }

    // YENİ: Açıklama zorunluluğu doğrulaması (kategori adıyla net bilgilendirme)
    const missingDescRows = rows.filter(r => {
      const hasValue = parseValue(r.cost) > 0 || parseValue(r.cash) > 0 || parseValue(r.card) > 0;
      return hasValue && !r.description.trim();
    });

    if (missingDescRows.length > 0) {
      const catNames = Array.from(new Set(missingDescRows.map(r => {
        const cat = CATEGORIES.find(c => c.id === r.categoryId);
        return cat ? cat.name : (r.categoryId === EXPENSE_CATEGORY_ID ? 'Gider & Masraf' : r.categoryId);
      }))).join(', ');
      toast.error(
        `HATA: "${catNames}" kutusunda tutar girilmiş ancak Açıklaması boş olan satır var! Lütfen açıklamasını yazın veya tutarı silin.`,
        { duration: 7000, icon: '📝' }
      );
      return;
    }

    isSavingRef.current = true
    setIsSaving(true)
    setSaveStatus('idle')
    setHasUnsavedChanges(false)

    try {
      const { error: summaryError } = await supabase
        .from('pos_daily_summaries')
        .upsert({
          date: currentDate,
          opening_cash: parseValue(openingCash),
          photo_cash: parseValue(photoCash),
          photo_card: parseValue(photoCard),
          daily_notes: dailyNotes
        }, { onConflict: 'date' })

      if (summaryError) throw summaryError

      await supabase.from('pos_transactions').delete().eq('date', currentDate)
      await supabase.from('pos_bank_transfers').delete().eq('date', currentDate)

      const finalCompId = posSettings.companyId === '' ? null : posSettings.companyId; 
      
      // GÜNCELLENDİ: Sadece açıklaması olan ve bir değeri olan satırları işle
      const filledRows = rows.filter(r => r.description.trim() !== '' && (parseValue(r.cost) > 0 || parseValue(r.cash) > 0 || parseValue(r.card) > 0))
      
      let transactionsToInsert: any[] = [];
      
      if (filledRows.length > 0) {
        transactionsToInsert = filledRows.map(r => {
          let desc = r.description;
          if (r.transferId && !desc.includes(r.transferId)) {
            desc = `${desc} [${r.transferId}]`;
          }
          return {
            date: currentDate, 
            category_id: r.categoryId, 
            description: desc, 
            cost: parseValue(r.cost), 
            cash: parseValue(r.cash), 
            card: parseValue(r.card),
            stock_id: r.stockId || null, 
            quantity: parseValue(r.quantity) || 1,
            company_id: finalCompId 
          };
        });
      }

      const fCash = parseValue(photoCash);
      const fCard = parseValue(photoCard);
      
      if (fCash > 0 || fCard > 0) {
        transactionsToInsert.push({
          date: currentDate,
          category_id: 'fotokopi',
          description: 'Günlük Fotokopi Satışı',
          cost: (fCash + fCard) * 0.5, 
          cash: fCash,
          card: fCard,
          stock_id: null,
          quantity: 1,
          company_id: finalCompId
        });
      }

      if (transactionsToInsert.length > 0) {
        const { error: transError } = await supabase.from('pos_transactions').insert(transactionsToInsert)
        if (transError) {
           console.error(transError);
           toast.error("Kayıt hatası! Lütfen Supabase'den pos_transactions tablosuna gerekli kolonları eklediğinizden emin olun.", {duration: 8000});
           throw transError;
        }
      }

      if (transfers.length > 0) {
        const transfersToInsert = transfers.map(t => ({
          date: currentDate, transfer_type: t.type, bank_id: t.bankId, amount: t.amount, description: t.description
        }))
        const { error: bankError } = await supabase.from('pos_bank_transfers').insert(transfersToInsert)
        if (bankError) throw bankError
      }

      await syncPosToMainSystem(currentDate, filledRows)

      const draftKey = `ctc_pos_draft_${currentDate}`
      localStorage.removeItem(draftKey)

      setHasUnsavedChanges(false)
      setIsDraftRestored(false)
      setIsSaving(false)
      setIsSyncing(true)
      
      await syncForwardBalances()
      await fetchDayData(currentDate)
      
      // Kayıt tamamlandıktan sonra localStorage taslağının temiz olduğundan emin ol
      localStorage.removeItem(draftKey)
      setHasUnsavedChanges(false)
      setIsDraftRestored(false)
      isSavingRef.current = false
      setIsSyncing(false)
      setSaveStatus('success')

      toast.success('Gün başarıyla kaydedildi, Ciro, Stoklar ve Bakiyeler güncellendi.')

      const dateParts = currentDate.split('-')
      const formattedDate = dateParts.length === 3 ? `${dateParts[2]}.${dateParts[1]}.${dateParts[0]}` : currentDate

      await logActivity(
        'retail',
        'UPDATE',
        `Mağaza Gün Sonu Kaydedildi (Tarih: ${formattedDate}, Nakit Ciro: ${formatMoney(grandTotalCash).formatted}, Kart Ciro: ${formatMoney(grandTotalCard).formatted})`,
        null,
        grandTotalCash + grandTotalCard,
        'TRY',
        null,
        {
          date: currentDate,
          cash_total: grandTotalCash,
          card_total: grandTotalCard,
          expense_total: expenseGrandTotal,
          rows_count: filledRows.length
        },
        finalCompId
      )

      setTimeout(() => setSaveStatus('idle'), 3000)
    } catch (error) {
      console.error("Kaydetme hatası:", error)
      setSaveStatus('error')
    } finally {
      isSavingRef.current = false
      setIsSaving(false)
      setIsSyncing(false)
    }
  }

  const toggleCostColumn = (categoryId: string) => {
    setShowCost(prev => ({ ...prev, [categoryId]: !prev[categoryId] }))
  }

  const handleInputChange = (id: string, field: keyof RetailRow, value: string) => {
    setHasUnsavedChanges(true)
    if (saveStatus !== 'idle') setSaveStatus('idle')
    
    setRows(prev => {
      const newRows = prev.map(row => row.id === id ? { ...row, [field]: value } : row)
      const changedRow = newRows.find(r => r.id === id)
      if (changedRow) {
        const catId = changedRow.categoryId
        const catRows = newRows.filter(r => r.categoryId === catId)
        
        let lastDataIndex = -1
        for (let i = catRows.length - 1; i >= 0; i--) {
          const r = catRows[i]
          if (r.description !== '' || r.cost !== '' || r.cash !== '' || r.card !== '') {
            lastDataIndex = i
            break
          }
        }
        
        const desiredRowCount = Math.max(INITIAL_ROWS_PER_CATEGORY, lastDataIndex + 2)
        let updatedCatRows = [...catRows]
        
        if (updatedCatRows.length < desiredRowCount) {
          const rowsToAdd = desiredRowCount - updatedCatRows.length
          for (let i = 0; i < rowsToAdd; i++) {
            updatedCatRows.push({
              id: `${catId}-${Date.now()}-${Math.random()}`, categoryId: catId, description: '', stockId: null, quantity: '', cost: '', cash: '', card: ''
            })
          }
        } else if (updatedCatRows.length > desiredRowCount) {
          updatedCatRows = updatedCatRows.slice(0, desiredRowCount)
        }
        return [...newRows.filter(r => r.categoryId !== catId), ...updatedCatRows]
      }
      return newRows
    })
  }

  const selectStockForRow = (rowId: string, stock: RawStock) => {
    setHasUnsavedChanges(true)
    if (saveStatus !== 'idle') setSaveStatus('idle')
    
    setRows(prev => prev.map(r => {
      if (r.id === rowId) {
        const newQty = (r.quantity === '' || r.quantity === '0') ? '1' : r.quantity;
        const qtyNum = parseValue(newQty) || 1;
        
        let unitPriceInTry = stock.unit_price;
        if (stock.currency === 'USD') unitPriceInTry = stock.unit_price * (rates.USD || 34.25);
        else if (stock.currency === 'EUR') unitPriceInTry = stock.unit_price * (rates.EUR || 37.80);
        
        const totalCostInTry = unitPriceInTry * qtyNum
        
        return { 
          ...r, 
          description: stock.name, 
          stockId: stock.id, 
          quantity: newQty,
          cost: formatValue(totalCostInTry) 
        }
      }
      return r
    }))
    setActiveDropdownId(null)
  }

  const handleInputBlur = (id: string, field: 'cost' | 'cash' | 'card', value: string) => {
    if (!value || value.trim() === '') return
    const parsedValue = parseValue(value)
    if (!isNaN(parsedValue) && parsedValue >= 0) {
      const formattedStr = parsedValue.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      setRows(prev => prev.map(row => row.id === id ? { ...row, [field]: formattedStr } : row))
    }
  }

  const handleOpeningCashBlur = (value: string) => {
    if (!value || value.trim() === '') return
    const parsed = parseValue(value)
    if (!isNaN(parsed)) {
      setOpeningCash(parsed.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
    }
  }

  const handlePhotoBlur = (type: 'cash' | 'card', value: string) => {
    if (!value || value.trim() === '') return
    const parsed = parseValue(value)
    if (!isNaN(parsed)) {
      const formatted = parsed.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      if (type === 'cash') setPhotoCash(formatted)
      else setPhotoCard(formatted)
    }
  }

  const handleAddTransfer = () => {
    const amount = parseValue(transferForm.amountStr)
    if (amount <= 0 || !transferForm.bankId) {
      toast.error('Lütfen geçerli bir tutar ve banka hesabı seçin.')
      return
    }

    setTransfers(prev => [...prev, {
      id: Date.now().toString(), type: transferForm.type, bankId: transferForm.bankId, amount: amount, description: transferForm.description, isNew: true
    }])
    
    setTransferForm(prev => ({ ...prev, amountStr: '', description: '' }))
    setHasUnsavedChanges(true)
    setSaveStatus('idle')
    setIsTransferModalOpen(false)
    toast.success("Listeye eklendi. İşlemi tamamlamak için 'Günü Kaydet' butonuna basınız!", { duration: 4000 })
  }

  const handleDeleteTransfer = (transferId: string) => {
    setTransfers(prev => prev.filter(t => t.id !== transferId))
    setHasUnsavedChanges(true)
    setSaveStatus('idle')
  }

  const calculateCategoryTotal = (catId: string, type: 'cost' | 'cash' | 'card') => {
    return rows.filter(r => r.categoryId === catId).reduce((acc, row) => acc + parseValue(row[type]), 0)
  }

  const changeDate = (days: number) => {
    const d = new Date(currentDate)
    d.setDate(d.getDate() + days)
    setCurrentDate(d.toISOString().split('T')[0])
  }

  const hasActiveDropdown = (catIds: string[]) => {
    if (!activeDropdownId) return false;
    return rows.some(r => catIds.includes(r.categoryId) && r.id === activeDropdownId);
  };

  const renderCategoryBox = (category: typeof CATEGORIES[0], index: number = 0) => {
    if (!category) return null;
    const catRows = rows.filter(r => r.categoryId === category.id)
    const catCost = calculateCategoryTotal(category.id, 'cost')
    const catCash = calculateCategoryTotal(category.id, 'cash') + (category.id === 'servis' ? deliveredTicketsCash : 0)
    const catCard = calculateCategoryTotal(category.id, 'card') + (category.id === 'servis' ? deliveredTicketsCard : 0)
    const isCostVisible = showCost[category.id]
    const isExpenseCat = category.id === EXPENSE_CATEGORY_ID
    const isCollapsed = isCategoryCollapsed(category.id)
    const catFilledRowsCount = catRows.filter(r => r.description?.trim() || parseValue(r.cost) > 0 || parseValue(r.cash) > 0 || parseValue(r.card) > 0).length

    return (
      <div 
        key={category.id} 
        style={{ animation: 'fadeInUp 0.4s both', animationDelay: `${0.1 + (index * 0.08)}s` }}
        className={`bg-[#070b14] border border-slate-700 rounded-lg flex flex-col shadow-lg w-full break-inside-avoid hover:border-slate-500/50 transition-colors ${catRows.some(r => r.id === activeDropdownId) ? 'z-50 relative' : 'relative z-10'}`}
      >
        <div 
          onClick={() => toggleCategoryCollapse(category.id)}
          className={`${category.color} ${isCollapsed ? 'rounded-[7px]' : 'rounded-t-[7px]'} px-2.5 py-1.5 flex justify-between items-center text-white text-[11px] font-normal cursor-pointer select-none hover:brightness-110 active:opacity-95 transition-all`}
        >
          <div className="flex items-center gap-1.5 overflow-hidden pr-2 flex-1 min-w-0">
            <div className="p-0.5 rounded bg-black/20 hover:bg-black/40 transition-transform">
              {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            </div>

            {!isExpenseCat && (
               <button 
                 type="button"
                 onClick={(e) => {
                   e.stopPropagation();
                   toggleCostColumn(category.id);
                 }} 
                 className="p-1 bg-black/20 hover:bg-black/40 rounded transition-colors shrink-0"
                 title={isCostVisible ? "Maliyet sütununu gizle" : "Maliyet sütununu göster"}
               >
                 {isCostVisible ? <EyeOff size={12} /> : <Eye size={12} />}
               </button>
            )}

            <span className="truncate font-medium">{category.name}</span>

            {catFilledRowsCount > 0 && (
              <span className="ml-1 px-1.5 py-0.5 bg-black/30 text-white/90 text-[9px] rounded-full font-mono font-medium shrink-0">
                {catFilledRowsCount} işlem
              </span>
            )}

            {category.id === 'servis' && deliveredTickets.length > 0 && (
              <span className="ml-1 px-1.5 py-0.5 bg-teal-950/80 border border-teal-300/40 text-teal-200 text-[9px] rounded font-mono shrink-0" title="Bugün teslim edilen servis fişi sayısı">
                {deliveredTickets.length} Fiş Teslim
              </span>
            )}
          </div>
          <div className="flex items-center shrink-0 text-[10px] font-mono font-normal">
            <div className="w-[55px] flex flex-col items-end pr-1 justify-center">
              <span className="text-white/80 leading-none mb-0.5 text-[8px] font-sans font-normal">NAKİT</span>
              <span>{catCash > 0 ? catCash.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0,00'}</span>
            </div>
            <div className="w-[55px] flex flex-col items-end pr-1 justify-center border-l border-white/20">
              <span className="text-white/80 leading-none mb-0.5 text-[8px] font-sans font-normal">K.KARTI</span>
              <span>{catCard > 0 ? catCard.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0,00'}</span>
            </div>
            {isCostVisible && !isExpenseCat && (
              <div className="w-[55px] flex flex-col items-end pr-1 justify-center border-l border-white/20">
                <span className="text-white/80 leading-none mb-0.5 text-[8px] font-sans font-normal">MALİYET</span>
                <span>{catCost > 0 ? catCost.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0,00'}</span>
              </div>
            )}
          </div>
        </div>

        {!isCollapsed && (
          <div className="flex flex-col divide-y divide-slate-700 pb-1 transition-all duration-300 relative">
            {isFetching && (
              <div className="absolute inset-0 bg-[#070b14]/50 backdrop-blur-[1px] z-10 flex items-center justify-center">
                <Loader2 className="animate-spin text-slate-400" size={16} />
              </div>
            )}
            {catRows.map((row, index) => {
              const isFirst = index === 0;
              const searchQ = (row.description || '').trim().toLocaleLowerCase('tr-TR');
              const isUpward = index >= Math.max(catRows.length - 2, 5);
              const isTooltipDownward = index < 2;
              const isDropdownOpen = activeDropdownId === row.id && !isExpenseCat;
              const hasMissingDesc = !row.description.trim() && (parseValue(row.cost) > 0 || parseValue(row.cash) > 0 || parseValue(row.card) > 0);
              
              // Açıklama girerken veya alana tıklandığında mağaza deposundaki ürünleri listele ve filtrele
              const rowFilteredStocks = isDropdownOpen
                ? storeStocks.filter(s => {
                    if (!searchQ) return true; // Boşken depodaki tüm ürünler listelensin
                    return s.name.toLocaleLowerCase('tr-TR').includes(searchQ) || (s.sku && s.sku.toLocaleLowerCase('tr-TR').includes(searchQ)) || barcodeContains(s.barcode, searchQ);
                  }).sort((a, b) => {
                    if (b.quantity > 0 && a.quantity <= 0) return 1;
                    if (a.quantity > 0 && b.quantity <= 0) return -1;
                    return a.name.localeCompare(b.name, 'tr-TR');
                  })
                : [];

              const trimmedDesc = row.description?.trim();
              const matchedStock = !isExpenseCat && trimmedDesc
                ? (row.stockId ? stocksById.get(row.stockId) : null) ||
                  stocksByName.get(trimmedDesc.toLocaleLowerCase('tr-TR'))
                : null;
              const stockSku = matchedStock?.sku?.trim();

              // Stoktan seçilen ürünün satış fiyatı yalnızca bilgi amaçlıdır; tutara, kayda veya hesaplara girmez.
              const collected = parseValue(row.cash) + parseValue(row.card);
              const priceHint = !isExpenseCat && row.stockId
                ? retailPriceHint(stocksById.get(row.stockId)?.retail_price, parseValue(row.quantity), collected)
                : null;
              // Eski günler bugünkü fiyatla, servis satırları da işçilik eklendiği için liste fiyatıyla kıyaslanmaz.
              const isPriceOff = !!priceHint?.isOff && category.id !== 'servis' && currentDate === new Date().toISOString().split('T')[0];
              const pricePlaceholder = priceHint && !row.cash && !row.card ? formatHintAmount(priceHint.expected) : null;
              const priceTitle = priceHint
                ? `${retailPriceHintText(priceHint)}${isPriceOff ? ' (girilen tutar bu fiyattan %20\'den fazla farklı)' : ''}`
                : undefined;

              let displayName = trimmedDesc || '';
              let displaySku = stockSku || null;

              if (displaySku && displayName.toLowerCase().includes(displaySku.toLowerCase())) {
                const regex = new RegExp(`\\s*\\[?${displaySku.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]?`, 'i');
                const cleaned = displayName.replace(regex, '').trim();
                if (cleaned) displayName = cleaned;
              }

              return (
              <div 
                key={row.id} 
                className={`flex text-[11px] hover:bg-slate-800/50 transition-colors group relative hover:z-30 ${isDropdownOpen ? 'z-40' : ''} ${hasMissingDesc ? 'bg-rose-950/30 ring-1 ring-rose-500/70' : ''}`}
                title={hasMissingDesc ? 'Açıklama boş bırakılamaz! Lütfen açıklama yazın veya tutarı temizleyin.' : undefined}
              >
                
                <div className="flex-1 min-w-[50px] relative flex group/desc">
                  {/* Mouse ile üzerine gelindiğinde veya tıklandığında çıkan ürün adı ve gri kod tooltip'i */}
                  {displayName && !isDropdownOpen && !hasMissingDesc && (
                    <div className={`absolute ${isTooltipDownward ? 'top-full mt-2' : 'bottom-full mb-2'} left-1 z-50 pointer-events-none hidden group-hover/desc:flex group-focus-within/desc:flex flex-col gap-1 bg-slate-800 border border-slate-600/80 text-[11px] px-2.5 py-1.5 rounded-lg shadow-2xl shadow-black/95 w-max max-w-[min(480px,calc(100vw-40px))] leading-snug animate-in fade-in zoom-in-95 duration-100 ring-1 ring-white/10 whitespace-normal break-words`}>
                      <div className="font-medium text-slate-200">
                        <span>{displayName}</span>
                        {displaySku && (
                          <span className="inline-block text-slate-400 font-mono text-[10px] bg-slate-900/90 border border-slate-700/80 px-1.5 py-0.5 rounded select-none align-middle ml-1.5">
                            [{displaySku}]
                          </span>
                        )}
                      </div>
                      {priceHint && (
                        <div className={`font-mono text-[11px] ${isPriceOff ? 'text-orange-400' : 'text-emerald-300'}`}>
                          {retailPriceHintText(priceHint)}
                        </div>
                      )}
                      {isTooltipDownward ? (
                        <div className="absolute -top-1 left-4 w-2 h-2 bg-slate-800 border-l border-t border-slate-600/80 rotate-45" />
                      ) : (
                        <div className="absolute -bottom-1 left-4 w-2 h-2 bg-slate-800 border-r border-b border-slate-600/80 rotate-45" />
                      )}
                    </div>
                  )}
                  <div className={`flex items-center w-full bg-transparent border-r border-slate-700 focus-within:bg-indigo-900/20 transition-colors ${row.stockId ? 'bg-emerald-900/10' : ''}`}>
                     {!isExpenseCat && (
                       <button
                         type="button"
                         tabIndex={-1}
                         onClick={(e) => {
                           e.stopPropagation();
                           setActiveDropdownId(activeDropdownId === row.id ? null : row.id);
                         }}
                         className="ml-1.5 shrink-0 text-slate-500 hover:text-indigo-400 cursor-pointer"
                         title={row.stockId ? (row.description ? `Stok: ${row.description}${displaySku ? ` [${displaySku}]` : ''}` : "Stoktan düşülecek ürün seçili") : "Depodaki ürünleri listele"}
                       >
                         {row.stockId ? <Package size={12} className="text-emerald-400" /> : <Search size={10} className="text-slate-500" />}
                       </button>
                     )}
                     <input 
                       type="text" 
                       placeholder={hasMissingDesc ? "⚠️ Açıklama giriniz..." : (isFirst ? "Açıklama veya Ürün Seç..." : "")} 
                       value={row.description} 
                       title={hasMissingDesc ? 'Açıklama boş bırakılamaz! Lütfen açıklama yazın veya tutarı temizleyin.' : undefined}
                       onChange={(e) => {
                          handleInputChange(row.id, 'description', e.target.value);
                          if(row.stockId) handleInputChange(row.id, 'stockId', '');
                          if(!isExpenseCat) setActiveDropdownId(row.id);
                       }} 
                       onFocus={() => !isExpenseCat && setActiveDropdownId(row.id)}
                       onKeyDown={(e) => {
                         // El okuyucu barkodu yazıp Enter gönderir: tam eşleşen ürün satıra bağlanır.
                         if (e.key !== 'Enter' || isExpenseCat) return
                         const hit = storeStocks.find(s => matchesBarcodeExactly(s.barcode, row.description))
                         if (hit) { e.preventDefault(); selectStockForRow(row.id, hit) }
                         else if (/^\d{8,13}$/.test(normalizeBarcode(row.description))) toast.error('Bu barkodla mağaza deposunda ürün bulunamadı.')
                       }}
                       className={`w-full bg-transparent px-2 py-1.5 text-slate-200 focus:outline-none placeholder:text-slate-600 font-sans font-normal transition-colors truncate ${hasMissingDesc ? 'text-rose-200 placeholder:text-rose-400 font-bold' : ''}`} 
                     />
                     {row.stockId && (
                       <button
                         type="button"
                         onClick={(e) => {
                           e.stopPropagation();
                           handleInputChange(row.id, 'stockId', '');
                         }}
                         className="pr-1.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                         title="Stok bağlantısını kaldır"
                       >
                         <X size={11} />
                       </button>
                     )}
                     {!isExpenseCat && !row.isExternalExpense && (row.description?.trim() || parseValue(row.cash) > 0 || parseValue(row.card) > 0 || parseValue(row.cost) > 0) && (
                       <button
                         type="button"
                         onClick={(e) => {
                           e.stopPropagation();
                           handleDeleteRow(row.id, row.categoryId);
                         }}
                         className="pr-1.5 text-slate-500 hover:text-rose-400 cursor-pointer opacity-0 group-hover:opacity-100 transition-opacity"
                         title="Bu satırı sil"
                       >
                         <Trash2 size={11} />
                       </button>
                     )}
                  </div>
                  
                  {isDropdownOpen && (
                     <div 
                       onMouseDown={(e) => e.stopPropagation()}
                       className={`absolute ${isUpward ? 'bottom-full mb-1 origin-bottom max-h-[180px]' : 'top-full mt-0.5 origin-top max-h-60'} left-0 z-50 bg-[#0f172a] border border-indigo-500/50 rounded-xl shadow-2xl shadow-black/80 overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150 ${isCostVisible ? 'w-[calc(100%+199px)]' : 'w-[calc(100%+144px)]'} min-w-[280px] max-w-[calc(100vw-32px)]`}
                     >
                        <div className="px-2.5 py-1.5 bg-slate-900/95 border-b border-slate-800 flex items-center justify-between text-[10px] text-indigo-300 font-normal shrink-0">
                           <div className="flex items-center gap-1.5">
                              <Package size={12} className="text-indigo-400" />
                              <span>{activeWarehouse?.name || 'Mağaza'} Deposu</span>
                           </div>
                           <span className="text-slate-400 text-[9px] font-mono font-normal">
                              {rowFilteredStocks.length} ürün
                           </span>
                        </div>

                        <div className="overflow-y-auto custom-scrollbar divide-y divide-slate-800/60 flex-1 min-h-0">
                           {rowFilteredStocks.length === 0 ? (
                              <div className="p-3 text-center text-slate-400 text-[10px]">
                                 {searchQ ? `"${row.description}" ile eşleşen ürün bulunamadı.` : 'Seçili depoda henüz kayıtlı ürün bulunmuyor.'}
                              </div>
                           ) : (
                              rowFilteredStocks.map(stock => {
                                 const isSelected = row.stockId === stock.id;
                                 const itemTooltip = stock.sku ? `${stock.name} [${stock.sku}]` : stock.name;
                                 return (
                                 <div 
                                   key={stock.id} 
                                   title={itemTooltip}
                                   onMouseDown={(e) => { 
                                      e.preventDefault(); 
                                      e.stopPropagation(); 
                                      selectStockForRow(row.id, stock); 
                                   }}
                                   className={`px-2.5 py-2 hover:bg-indigo-600 hover:text-white cursor-pointer transition-colors flex justify-between items-center ${isSelected ? 'bg-indigo-950/60 text-indigo-200' : ''}`}
                                 >
                                    <div className="flex flex-col min-w-0 pr-2">
                                       <span className="font-normal text-[11px] truncate text-slate-200">{stock.name}</span>
                                       {stock.sku && <span className="text-[9px] text-slate-400 font-mono font-normal truncate">{stock.sku}</span>}
                                    </div>
                                    <div className="flex gap-2 items-center shrink-0">
                                       {stock.quantity > 0 ? (
                                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono font-normal">
                                             Stk: {stock.quantity}
                                          </span>
                                       ) : (
                                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700 font-mono font-normal">
                                             Stk: 0
                                          </span>
                                       )}
                                       <div className="flex flex-col items-end font-mono font-normal">
                                          {Number(stock.retail_price) > 0 ? (
                                             <span className="text-[10px] text-emerald-300">Satış: {formatHintAmount(Number(stock.retail_price))} ₺</span>
                                          ) : (
                                             <span className="text-[10px] text-slate-500">Fiyat yok</span>
                                          )}
                                          {isCostVisible && (
                                             <span className="text-[9px] text-rose-300/70" title="KDV hariç birim maliyet">
                                                Maliyet: {formatMoney(stock.unit_price, stock.currency).formatted}
                                             </span>
                                          )}
                                       </div>
                                    </div>
                                 </div>
                                 );
                              })
                           )}
                        </div>
                     </div>
                  )}
                </div>

                {!isExpenseCat && (
                   <input 
                     type="text" 
                     inputMode="numeric" 
                     placeholder={isFirst ? "1" : ""} 
                     value={row.quantity} 
                     onChange={(e) => {
                       handleInputChange(row.id, 'quantity', e.target.value);
                       if (row.stockId) {
                          const stock = stocks.find(s => s.id === row.stockId);
                          if (stock) {
                             const qty = parseValue(e.target.value) || 1;
                             let unitPriceInTry = stock.unit_price;
                             if (stock.currency === 'USD') unitPriceInTry = stock.unit_price * (rates.USD || 34.25);
                             else if (stock.currency === 'EUR') unitPriceInTry = stock.unit_price * (rates.EUR || 37.80);
                             handleInputChange(row.id, 'cost', formatValue(unitPriceInTry * qty));
                          }
                       }
                     }} 
                     className="w-[34px] shrink-0 bg-transparent text-center px-0.5 py-1 text-slate-300 focus:outline-none focus:bg-indigo-900/20 border-r border-slate-700 font-mono font-normal transition-colors" 
                     title="Adet"
                   />
                )}

                <input 
                  type="text" 
                  inputMode="decimal" 
                  placeholder={pricePlaceholder ?? (isFirst ? "0,00" : "")} 
                  title={priceTitle}
                  value={row.cash} 
                  onChange={(e) => handleInputChange(row.id, 'cash', e.target.value)} 
                  onBlur={(e) => handleInputBlur(row.id, 'cash', e.target.value)} 
                  className={`w-[55px] shrink-0 bg-transparent pr-1 pl-0.5 py-1 ${isPriceOff ? 'text-orange-400 focus:text-emerald-400' : 'text-emerald-400'} text-right focus:outline-none focus:bg-indigo-900/20 border-r border-slate-700 font-mono font-normal ${pricePlaceholder ? 'placeholder:text-slate-500' : 'placeholder:text-emerald-900/40'} transition-colors ${isExpenseCat ? 'text-amber-400 focus:bg-amber-900/20 placeholder:text-amber-900/40' : ''}`} 
                />
                <input 
                  type="text" 
                  inputMode="decimal" 
                  placeholder={pricePlaceholder ?? (isFirst ? "0,00" : "")} 
                  title={priceTitle}
                  value={row.card} 
                  onChange={(e) => handleInputChange(row.id, 'card', e.target.value)} 
                  onBlur={(e) => handleInputBlur(row.id, 'card', e.target.value)} 
                  className={`w-[55px] shrink-0 bg-transparent pr-1 pl-0.5 py-1 ${isPriceOff ? 'text-orange-400 focus:text-purple-400' : 'text-purple-400'} text-right focus:outline-none focus:bg-indigo-900/20 font-mono font-normal ${pricePlaceholder ? 'placeholder:text-slate-500' : 'placeholder:text-purple-900/40'} transition-colors ${(isCostVisible && !isExpenseCat) ? 'border-r border-slate-700' : ''} ${isExpenseCat ? 'focus:bg-amber-900/20' : ''}`} 
                />
                {(isCostVisible && !isExpenseCat) && (
                  <input 
                    type="text" 
                    inputMode="decimal" 
                    placeholder={isFirst ? "0,00" : ""} 
                    value={row.cost} 
                    onChange={(e) => handleInputChange(row.id, 'cost', e.target.value)} 
                    onBlur={(e) => handleInputBlur(row.id, 'cost', e.target.value)} 
                    className="w-[55px] shrink-0 bg-transparent pr-1 pl-0.5 py-1 text-rose-400 text-right focus:outline-none focus:bg-indigo-900/20 font-mono font-normal placeholder:text-rose-900/40 transition-colors" 
                  />
                )}
              </div>
              )
            })}

            <div className="pt-1 px-2 pb-0.5 flex justify-start">
              <button
                type="button"
                onClick={() => handleAddEmptyRow(category.id)}
                className="text-[10px] text-slate-500 hover:text-indigo-400 flex items-center gap-1 transition-colors py-0.5 px-1.5 rounded hover:bg-slate-800/60 cursor-pointer"
                title="Yeni satır ekle"
              >
                <Plus size={11} /> <span>Satır Ekle</span>
              </button>
            </div>
          </div>
        )}

        {!isCollapsed && category.id === 'servis' && (
          <div className="border-t border-teal-500/20 bg-[#08101d] rounded-b-[7px] p-2 flex flex-col">
            <div className="flex items-center justify-between pb-1 border-b border-slate-800">
              <div className="flex items-center gap-1.5 text-teal-400 font-bold text-[10px]">
                <Wrench size={11} className="text-teal-400" />
                <span>Günün Teslim Edilen Servis Fişleri ({deliveredTickets.length})</span>
              </div>
              <span className="text-[9px] text-slate-400 italic">
                {deliveredTickets.length > 0 ? '* Fişten tahsil edildi' : ''}
              </span>
            </div>

            {deliveredTickets.length > 0 ? (
              <>
                <div className="divide-y divide-slate-800/60 max-h-40 overflow-y-auto custom-scrollbar my-1">
                  {deliveredTickets.map(t => (
                    <div key={t.id} className="py-1.5 flex items-center justify-between text-[10px] hover:bg-slate-800/40 px-1 rounded transition-colors">
                      <div className="flex items-center gap-1.5 min-w-0 flex-1 pr-2">
                        <a
                          href={`/technical-service?search=${t.ticket_no}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono font-bold text-teal-300 hover:text-teal-200 flex items-center gap-0.5 shrink-0 hover:underline"
                          title="Teknik Servis sayfasına git"
                        >
                          {t.ticket_no}
                          <ExternalLink size={9} />
                        </a>
                        <span className="text-slate-300 truncate font-sans">
                          {t.brand_model} • <span className="text-slate-400">{t.customer_name}</span>
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 font-mono">
                        {t.payment_method === 'free' && Number(t.parts_cost) > 0 && (
                          <span className="text-[8px] px-1.5 py-0.5 rounded font-sans font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20" title="Stoktan kullanılan yedek parça maliyeti (SMM)">
                            Parça Mly: {formatMoney(Number(t.parts_cost), 'TRY').formatted}
                          </span>
                        )}
                        <span className={`text-[8px] px-1.5 py-0.5 rounded font-sans font-medium border ${
                          t.payment_method === 'cash' ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' :
                          t.payment_method === 'card' ? 'bg-purple-500/15 text-purple-300 border-purple-500/30' :
                          t.payment_method === 'bank' ? 'bg-sky-500/15 text-sky-300 border-sky-500/30' :
                          (t.payment_method === 'customer_debt' || t.payment_method === 'customer_account') ? 'bg-amber-500/15 text-amber-300 border-amber-500/30' :
                          'bg-slate-800 text-slate-400 border-slate-700'
                        }`}>
                          {t.payment_method === 'cash' ? 'Nakit' :
                           t.payment_method === 'card' ? 'K.Kartı' :
                           t.payment_method === 'bank' ? 'Havale' :
                           (t.payment_method === 'customer_debt' || t.payment_method === 'customer_account') ? 'Veresiye' : 'Ücretsiz'}
                        </span>
                        <span className="text-slate-100 font-bold text-[10px]">
                          {formatMoney(t.payment_method === 'free' ? 0 : t.total_cost, 'TRY').formatted}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="pt-1.5 border-t border-slate-800/80 flex items-center justify-between text-[9px] font-mono">
                  <span className="text-slate-400">Fişli Servis Cirosu:</span>
                  <span className="text-teal-300 font-bold">{formatMoney(deliveredTicketsTotal, 'TRY').formatted}</span>
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono font-bold text-slate-200 mt-0.5">
                  <span className="text-slate-400 font-sans text-[9px]">Günün Toplam Servis Hacmi:</span>
                  <span className="text-emerald-400">{formatMoney(catCash + catCard, 'TRY').formatted}</span>
                </div>
              </>
            ) : (
              <div className="py-2 text-center text-slate-400 text-[10px] italic">
                Bugün teknik servisten teslim edilen fişli cihaz bulunmuyor.
              </div>
            )}

            {externalCashInflows.length > 0 && (
              <div className="mt-2 pt-2 border-t border-emerald-500/20 flex flex-col">
                <div className="flex items-center justify-between pb-1 border-b border-slate-800">
                  <div className="flex items-center gap-1.5 text-emerald-400 font-bold text-[10px]">
                    <Wallet size={11} className="text-emerald-400" />
                    <span>Günün Cari / Harici Nakit Tahsilatları ({externalCashInflows.length})</span>
                  </div>
                  <span className="text-[9px] text-emerald-300/80 italic">* Mağaza Kasasına Eklendi</span>
                </div>
                <div className="divide-y divide-slate-800/60 max-h-32 overflow-y-auto custom-scrollbar my-1">
                  {externalCashInflows.map(inflow => (
                    <div key={inflow.id} className="py-1.5 flex items-center justify-between text-[10px] hover:bg-slate-800/40 px-1 rounded transition-colors">
                      <span className="text-slate-300 truncate pr-2 font-sans" title={inflow.description}>
                        {inflow.description}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0 font-mono">
                        <span className="text-[8px] px-1.5 py-0.5 rounded font-sans font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          Cari Tahsilat
                        </span>
                        <span className="text-emerald-400 font-bold text-[10px]">
                          +{formatMoney(inflow.amount, 'TRY').formatted}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="pt-1 border-t border-slate-800/80 flex items-center justify-between text-[9px] font-mono">
                  <span className="text-slate-400">Toplam Cari / Harici Tahsilat:</span>
                  <span className="text-emerald-400 font-bold">+{formatMoney(externalCashInflowsTotal, 'TRY').formatted}</span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col h-[calc(100vh-32px)] bg-[#0d1322] relative overflow-hidden">
      <Toaster position="bottom-right" containerStyle={{ zIndex: 99999999 }} toastOptions={{ style: { background: '#0f172a', color: '#fff', border: '1px solid #1e293b', fontSize: '12px' } }} />
      
      {/* ÇÖKME UYARISI */}
      {isDraftRestored && (
        <div className="bg-amber-500/10 border-b border-amber-500/30 text-amber-400 px-4 py-2 text-[11px] font-bold flex flex-wrap items-center justify-between gap-2 shrink-0 animate-in slide-in-from-top-2 duration-300">
          <div className="flex items-center gap-2">
            <AlertTriangle size={15} className="text-amber-500 shrink-0" />
            <span>Sistem kapanması algılandı! Ekrana girdiğiniz ama kaydetmediğiniz güncel veriler tarayıcı hafızasından kurtarıldı. Kontrol edip sağ üstten "Günü Kaydet"e basın veya:</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button 
              type="button"
              onClick={handleDiscardDraft}
              className="px-2 py-0.5 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 rounded text-[10px] font-bold transition-colors cursor-pointer flex items-center gap-1"
              title="Taslağı sil ve veritabanındaki kayıtlı verilere geri dön"
            >
              <RotateCcw size={11} /> Taslağı At (Veritabanından Yükle)
            </button>
            <button onClick={() => setIsDraftRestored(false)} className="text-amber-500 hover:text-amber-400 p-1" title="Uyarıyı Kapat"><X size={14}/></button>
          </div>
        </div>
      )}

      {/* ÜST BİLGİ BARI */}
      <div style={{ animation: 'fadeInDown 0.4s both' }} className="flex items-center justify-between gap-1.5 px-2 py-1.5 bg-[#0a0f1d] border-b border-slate-800 shrink-0 select-none shadow-sm z-10 overflow-x-auto">
        
        {/* SOL GRUP */}
        <div className="flex items-center gap-1.5 text-xs font-mono shrink-0">
          {/* KASA */}
          <div 
            className="flex items-center gap-1.5 bg-indigo-950/30 border border-indigo-500/30 px-2 py-1 rounded-lg" 
            title={`Dünden Devir: ${openingCash || '0,00'} ₺\nNakit Giriş: ${formatMoney(grandTotalCash + deliveredTicketsCash + externalCashInflowsTotal, 'TRY').formatted} (Mağaza: ${formatMoney(grandTotalCash, 'TRY').formatted} + Servis: ${formatMoney(deliveredTicketsCash, 'TRY').formatted}${externalCashInflowsTotal > 0 ? ` + Cari Tahsilat: ${formatMoney(externalCashInflowsTotal, 'TRY').formatted}` : ''})\nNakit Gider: ${formatMoney(expenseCash, 'TRY').formatted}${registerTransferOut + registerTransferIn > 0 ? `\nKasa Virmanı: -${formatMoney(registerTransferOut, 'TRY').formatted} / +${formatMoney(registerTransferIn, 'TRY').formatted}` : ''}\nKasa Sonu: ${formatMoney(calculatedKasa, 'TRY').formatted}`}
          >
            <span className="text-slate-400 font-sans font-bold text-[9px] uppercase">Kasa:</span>
            <span className="text-indigo-400 font-black text-xs font-mono">{formatMoney(calculatedKasa, 'TRY').formatted}</span>
            <button onClick={handleOpenTransferModal} className="p-0.5 bg-indigo-600/20 hover:bg-indigo-600/50 text-indigo-300 rounded transition-colors" title="Bankaya Para Yatır / Çek">
              <Landmark size={13} />
            </button>
          </div>
          
          {/* NAKİT SATIŞ & TAHSİLAT */}
          <div className="flex items-center gap-1.5 bg-emerald-950/30 border border-emerald-500/30 px-2 py-1 rounded-lg" title={`Toplam Nakit: ${formatMoney(grandTotalCash + deliveredTicketsCash + externalCashInflowsTotal, 'TRY').formatted} (Mağaza: ${formatMoney(grandTotalCash, 'TRY').formatted}, Servis: ${formatMoney(deliveredTicketsCash, 'TRY').formatted}${externalCashInflowsTotal > 0 ? `, Cari Tahsilat: ${formatMoney(externalCashInflowsTotal, 'TRY').formatted}` : ''})`}>
            <Wallet size={13} className="text-emerald-500 shrink-0"/>
            <div className="flex flex-col">
              <div className="flex items-center gap-1">
                <span className="text-slate-400 font-sans font-bold text-[9px] uppercase">Nakit:</span>
                <span className="text-emerald-400 font-bold text-xs font-mono">{formatMoney(grandTotalCash + deliveredTicketsCash + externalCashInflowsTotal, 'TRY').formatted}</span>
              </div>
              <div className="flex items-center gap-1 text-[8px] font-sans text-slate-400 leading-none mt-0.5">
                <span>Mğz: <b className="text-emerald-300 font-normal font-mono">{formatMoney(grandTotalCash, 'TRY').formatted}</b></span>
                {deliveredTicketsCash > 0 && (
                  <>
                    <span>•</span>
                    <span>Srv: <b className="text-teal-300 font-normal font-mono">{formatMoney(deliveredTicketsCash, 'TRY').formatted}</b></span>
                  </>
                )}
                {externalCashInflowsTotal > 0 && (
                  <>
                    <span>•</span>
                    <span>Cari: <b className="text-emerald-400 font-normal font-mono">{formatMoney(externalCashInflowsTotal, 'TRY').formatted}</b></span>
                  </>
                )}
              </div>
            </div>
          </div>
          
          {/* KREDİ KARTI SATIŞ & TAHSİLAT */}
          <div className="flex items-center gap-1.5 bg-purple-950/30 border border-purple-500/30 px-2 py-1 rounded-lg" title={`Toplam Kredi Kartı: ${formatMoney(grandTotalCard + deliveredTicketsCard, 'TRY').formatted} (Mağaza: ${formatMoney(grandTotalCard, 'TRY').formatted}, Servis: ${formatMoney(deliveredTicketsCard, 'TRY').formatted})`}>
            <CreditCard size={13} className="text-purple-500 shrink-0"/>
            <div className="flex flex-col">
              <div className="flex items-center gap-1">
                <span className="text-slate-400 font-sans font-bold text-[9px] uppercase">K.Kartı:</span>
                <span className="text-purple-400 font-bold text-xs font-mono">{formatMoney(grandTotalCard + deliveredTicketsCard, 'TRY').formatted}</span>
              </div>
              <div className="flex items-center gap-1 text-[8px] font-sans text-slate-400 leading-none mt-0.5">
                <span>Mğz: <b className="text-purple-300 font-normal font-mono">{formatMoney(grandTotalCard, 'TRY').formatted}</b></span>
                {deliveredTicketsCard > 0 && (
                  <>
                    <span>•</span>
                    <span>Srv: <b className="text-teal-300 font-normal font-mono">{formatMoney(deliveredTicketsCard, 'TRY').formatted}</b></span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* SERVİS FİŞLERİ TAHSİLAT KUTUSU */}
          <div className="flex items-center gap-1.5 bg-teal-950/30 border border-teal-500/30 px-2 py-1 rounded-lg" title={`Bugün teslim edilen ${deliveredTickets.length} servis fişinden tahsil edilen toplam tutar`}>
            <Wrench size={13} className="text-teal-400 shrink-0"/>
            <div className="flex flex-col">
              <div className="flex items-center gap-1">
                <span className="text-teal-300 font-sans font-bold text-[9px] uppercase">Servis:</span>
                <span className="text-teal-300 font-bold text-xs font-mono">{formatMoney(deliveredTicketsTotal, 'TRY').formatted}</span>
              </div>
              <div className="flex items-center gap-1 text-[8px] font-mono text-slate-400 leading-none mt-0.5">
                <span className="text-emerald-400">N: {formatMoney(deliveredTicketsCash, 'TRY').formatted}</span>
                <span>•</span>
                <span className="text-purple-400">K: {formatMoney(deliveredTicketsCard, 'TRY').formatted}</span>
              </div>
            </div>
          </div>
          
          {/* TOPLAM GİDER */}
          <div className="flex items-center gap-1.5 bg-amber-950/30 border border-amber-500/30 px-2 py-1 rounded-lg" title={`Toplam Gider: ${formatMoney(expenseGrandTotal, 'TRY').formatted} (Nakit: ${formatMoney(expenseCash, 'TRY').formatted} + Kart: ${formatMoney(expenseCard, 'TRY').formatted})`}>
            <span className="text-slate-400 font-sans font-bold text-[9px] uppercase">Gider:</span>
            <span className="text-amber-400 font-bold text-xs font-mono">{formatMoney(expenseGrandTotal, 'TRY').formatted}</span>
          </div>
        </div>

        {/* SAĞ GRUP */}
        <div className="flex items-center gap-1.5 shrink-0">
          
          <div className="flex items-center gap-1.5 bg-blue-950/30 border border-blue-500/30 px-2 py-1 rounded-lg">
            <span className="text-blue-400 font-sans font-bold text-[9px] uppercase tracking-wide">🖨️ Foto:</span>
            <div className="flex items-center gap-1">
              <span className="text-slate-400 text-[9px] font-bold">N</span>
              <input 
                type="text" 
                inputMode="decimal" 
                placeholder="0,00" 
                value={photoCash} 
                onChange={(e) => { setPhotoCash(e.target.value); setHasUnsavedChanges(true); setSaveStatus('idle'); }} 
                onBlur={(e) => handlePhotoBlur('cash', e.target.value)} 
                className="w-14 bg-[#070b14] border border-slate-700 text-emerald-400 text-right focus:outline-none focus:border-blue-500 font-mono font-bold text-[11px] rounded px-1 py-0.5 placeholder:text-slate-600 transition-colors" 
              />
            </div>
            <div className="flex items-center gap-1">
              <span className="text-slate-400 text-[9px] font-bold">K</span>
              <input 
                type="text" 
                inputMode="decimal" 
                placeholder="0,00" 
                value={photoCard} 
                onChange={(e) => { setPhotoCard(e.target.value); setHasUnsavedChanges(true); setSaveStatus('idle'); }} 
                onBlur={(e) => handlePhotoBlur('card', e.target.value)} 
                className="w-14 bg-[#070b14] border border-slate-700 text-purple-400 text-right focus:outline-none focus:border-blue-500 font-mono font-bold text-[11px] rounded px-1 py-0.5 placeholder:text-slate-600 transition-colors" 
              />
            </div>
          </div>

          <button 
            type="button"
            onClick={handleOpenReturnModal}
            className="flex items-center gap-1 px-2.5 py-1 bg-rose-950/40 hover:bg-rose-900/50 text-rose-300 hover:text-white border border-rose-700/40 hover:border-rose-500/70 rounded-lg text-xs font-bold transition-all active:scale-95 shadow-sm shadow-rose-950/20 group cursor-pointer shrink-0"
            title="Müşteriden Satış İadesi Al (Nakit / Kredi Kartı / Kesintili)"
          >
            <RotateCcw size={13} className="text-rose-400 group-hover:rotate-[-45deg] transition-transform duration-200" />
            <span>İade Al</span>
          </button>

          <button onClick={() => setIsSettingsModalOpen(true)} className="p-1 hover:bg-slate-800 rounded-lg text-slate-400 transition-colors shrink-0" title="Mağaza Hesap Ayarları">
            <Settings size={16} />
          </button>

          <button 
            type="button"
            onClick={toggleAllCategories}
            className="flex items-center gap-1 px-2.5 py-1 bg-slate-800/90 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 rounded-lg text-xs font-semibold transition-all shrink-0 cursor-pointer shadow-sm select-none"
            title={isAllCollapsed ? "Tüm grupları genişlet" : "Tüm grupları daralt (ekran alanından tasarruf et)"}
          >
            {isAllCollapsed ? <ChevronDown size={13} className="text-indigo-400" /> : <ChevronRight size={13} className="text-amber-400" />}
            <span className="hidden sm:inline">{isAllCollapsed ? "Tümünü Aç" : "Tümünü Daralt"}</span>
          </button>

          <div className="flex items-center gap-0.5 bg-[#070b14] border border-slate-700 rounded-lg p-0.5 relative shrink-0">
            <button onClick={() => changeDate(-1)} disabled={isFetching || isSaving || isSyncing} className="p-0.5 hover:bg-slate-800 rounded text-slate-400 transition-colors disabled:opacity-50">
              <ChevronLeft size={15} />
            </button>
            <div onClick={() => !isFetching && !isSaving && !isSyncing && dateInputRef.current?.showPicker()} className="flex items-center gap-1.5 px-1.5 py-0.5 text-xs font-bold text-white min-w-[105px] justify-center cursor-pointer hover:bg-slate-800/80 rounded transition-colors group">
              <Calendar size={13} className="text-indigo-400 group-hover:text-indigo-300 transition-colors"/>
              <span>{currentDate.split('-').reverse().join('.')}</span>
            </div>
            <input 
              ref={dateInputRef} 
              type="date" 
              value={currentDate} 
              onChange={(e) => { if (e.target.value) setCurrentDate(e.target.value); }} 
              className="sr-only" 
              style={{ colorScheme: 'dark' }} 
            />
            <button onClick={() => changeDate(1)} disabled={isFetching || isSaving || isSyncing} className="p-0.5 hover:bg-slate-800 rounded text-slate-400 transition-colors disabled:opacity-50">
              <ChevronRight size={15} />
            </button>
          </div>
          
          <button 
            onClick={saveDayData}
            disabled={isSaving || isSyncing || isFetching || saveStatus === 'success' || !hasUnsavedChanges}
            className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all shadow-lg min-w-[115px] justify-center shrink-0 whitespace-nowrap
              ${saveStatus === 'success' ? 'bg-emerald-600 text-white shadow-emerald-900/20' : 
                saveStatus === 'error' ? 'bg-rose-600 text-white shadow-rose-900/20' : 
                'bg-blue-600 hover:bg-blue-700 text-white active:scale-95 shadow-blue-900/20 disabled:opacity-30 disabled:active:scale-100 disabled:cursor-not-allowed'}`}
          >
            {isSaving ? (
              <><Loader2 size={14} className="animate-spin" /> Kaydediliyor...</>
            ) : isSyncing ? (
              <><Loader2 size={14} className="animate-spin text-amber-300" /> İşleniyor...</>
            ) : saveStatus === 'success' ? (
              <>Kaydedildi ✅</>
            ) : saveStatus === 'error' ? (
              <>Hata! Tekrar Dene</>
            ) : (
              <><Save size={14} /> Günü Kaydet</>
            )}
          </button>
        </div>
      </div>

      {/* GRID ALANI */}
      <div className="flex-1 overflow-y-auto custom-scrollbar px-1.5 pt-2.5 pb-28">
        <div className="flex flex-col xl:flex-row gap-3 items-start h-full">
          
          {/* SOL BÖLÜM */}
          <div className="flex-1 min-w-0 w-full">
            <div className="hidden xl:grid grid-cols-3 gap-3 items-start">
              <div className={`flex flex-col gap-3 ${hasActiveDropdown([CATEGORIES[0].id, CATEGORIES[3].id]) ? 'z-40 relative' : 'relative z-10'}`}>
                {renderCategoryBox(CATEGORIES[0], 0)}
                {renderCategoryBox(CATEGORIES[3], 3)}
              </div>
              <div className={`flex flex-col gap-3 ${hasActiveDropdown([CATEGORIES[1].id, CATEGORIES[4].id]) ? 'z-40 relative' : 'relative z-10'}`}>
                {renderCategoryBox(CATEGORIES[1], 1)}
                {renderCategoryBox(CATEGORIES[4], 4)}
              </div>
              <div className={`flex flex-col gap-3 ${hasActiveDropdown([CATEGORIES[2].id, CATEGORIES[5].id]) ? 'z-40 relative' : 'relative z-10'}`}>
                {renderCategoryBox(CATEGORIES[2], 2)}
                {renderCategoryBox(CATEGORIES[5], 5)}
              </div>
            </div>
            
            <div className="hidden md:grid xl:hidden grid-cols-2 gap-3 items-start">
              <div className={`flex flex-col gap-3 ${hasActiveDropdown([CATEGORIES[0].id, CATEGORIES[2].id, CATEGORIES[4].id]) ? 'z-40 relative' : 'relative z-10'}`}>
                {renderCategoryBox(CATEGORIES[0], 0)}
                {renderCategoryBox(CATEGORIES[2], 2)}
                {renderCategoryBox(CATEGORIES[4], 4)}
              </div>
              <div className={`flex flex-col gap-3 ${hasActiveDropdown([CATEGORIES[1].id, CATEGORIES[3].id, CATEGORIES[5].id]) ? 'z-40 relative' : 'relative z-10'}`}>
                {renderCategoryBox(CATEGORIES[1], 1)}
                {renderCategoryBox(CATEGORIES[3], 3)}
                {renderCategoryBox(CATEGORIES[5], 5)}
              </div>
            </div>
            
            <div className="grid md:hidden grid-cols-1 gap-3 items-start">
              {CATEGORIES.map((cat, idx) => renderCategoryBox(cat, idx))}
            </div>
          </div>

          {/* SAĞ BÖLÜM */}
          <div className="w-full xl:w-[340px] 2xl:w-[380px] shrink-0 xl:pl-1 sticky top-0 flex flex-col gap-3 pb-4 z-20">
            
            {/* GİDER & MASRAF */}
            <div style={{ animation: 'fadeInUp 0.4s both 0.6s' }} className="bg-[#070b14] border border-slate-700 rounded-lg flex flex-col overflow-hidden h-fit shadow-lg w-full hover:border-slate-500/50 transition-colors shrink-0">
              <div 
                onClick={() => toggleCategoryCollapse(EXPENSE_CATEGORY_ID)}
                className={`bg-amber-600 ${isCategoryCollapsed(EXPENSE_CATEGORY_ID) ? 'rounded-[7px]' : 'rounded-t-[7px]'} px-2.5 py-1.5 flex justify-between items-center text-white text-[11px] font-normal cursor-pointer select-none hover:brightness-110 active:opacity-95 transition-all`}
              >
                <div className="flex items-center gap-1.5 overflow-hidden pr-2 flex-1 min-w-0">
                  <div className="p-0.5 rounded bg-black/20 hover:bg-black/40 transition-transform">
                    {isCategoryCollapsed(EXPENSE_CATEGORY_ID) ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  </div>
                  <span className="truncate">Gider & Masraf</span>
                  {expenseRows.filter(r => r.description?.trim() || parseValue(r.cash) > 0 || parseValue(r.card) > 0).length > 0 && (
                    <span className="ml-1 px-1.5 py-0.2 bg-black/30 text-white/90 text-[9px] rounded-full font-mono font-medium shrink-0">
                      {expenseRows.filter(r => r.description?.trim() || parseValue(r.cash) > 0 || parseValue(r.card) > 0).length}
                    </span>
                  )}
                </div>
                <div className="flex items-center shrink-0 text-[10px] font-mono font-normal">
                  <div className="w-[55px] flex flex-col items-end pr-1 justify-center">
                    <span className="text-white/80 leading-none mb-0.5 text-[8px] font-sans font-normal">NAKİT</span>
                    <span>{expenseCash > 0 ? expenseCash.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0,00'}</span>
                  </div>
                  <div className="w-[55px] flex flex-col items-end pr-1 justify-center border-l border-white/20">
                    <span className="text-white/80 leading-none mb-0.5 text-[8px] font-sans font-normal">K.KARTI</span>
                    <span>{expenseCard > 0 ? expenseCard.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0,00'}</span>
                  </div>
                </div>
              </div>

              {!isCategoryCollapsed(EXPENSE_CATEGORY_ID) && (
                <div className="flex flex-col divide-y divide-slate-700 pb-1 transition-all duration-300 relative">
                  {isFetching && (
                    <div className="absolute inset-0 bg-[#070b14]/50 backdrop-blur-[1px] z-10 flex items-center justify-center">
                      <Loader2 className="animate-spin text-slate-400" size={16} />
                    </div>
                  )}
                  {expenseRows.map((row, index) => {
                    const hasMissingDesc = !row.description.trim() && (parseValue(row.cash) > 0 || parseValue(row.card) > 0);
                    const isExt = row.isExternalExpense || row.transferId?.startsWith('EXP-') || row.description?.includes('[EXP-') || row.description?.startsWith('Gider Ödemesi');
                    const expTooltip = hasMissingDesc 
                      ? 'Açıklama boş bırakılamaz! Lütfen açıklama yazın veya tutarı silin.' 
                      : (isExt ? `Genel Giderler modülünden gelen sabit gider: ${row.description}` : (row.description?.trim() || undefined));
                    return (
                    <div 
                      key={row.id} 
                      className={`flex text-[11px] hover:bg-slate-800/50 transition-colors group ${hasMissingDesc ? 'bg-rose-950/30 ring-1 ring-rose-500/70' : ''} ${isExt ? 'bg-amber-950/10' : ''}`}
                      title={expTooltip}
                    >
                      <div className="flex-1 min-w-[50px] relative flex items-center border-r border-slate-700 overflow-hidden">
                        {isExt && (
                          <span 
                            className="ml-1.5 px-1 py-0.5 rounded text-[8px] font-medium bg-amber-500/20 text-amber-300 border border-amber-500/30 shrink-0 select-none cursor-help font-mono"
                            title="Genel Giderler'den otomatik gelen sabit gider ödemesi"
                          >
                            Genel Gider
                          </span>
                        )}
                        <input 
                          type="text" 
                          placeholder={hasMissingDesc ? "⚠️ Açıklama yazınız..." : (index === 0 ? "Açıklama / Masraf Kalemi..." : "")} 
                          value={row.description} 
                          title={expTooltip}
                          onChange={(e) => handleInputChange(row.id, 'description', e.target.value)} 
                          className={`w-full bg-transparent px-2 py-1.5 text-slate-200 focus:outline-none focus:bg-amber-900/20 placeholder:text-slate-600 font-sans font-normal transition-colors truncate ${hasMissingDesc ? 'text-rose-200 placeholder:text-rose-400 font-bold' : ''}`} 
                        />
                        {!isExt && (row.description?.trim() || parseValue(row.cash) > 0 || parseValue(row.card) > 0) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteRow(row.id, row.categoryId);
                            }}
                            className="pr-1.5 text-slate-500 hover:text-rose-400 cursor-pointer opacity-0 group-hover:opacity-100 transition-opacity"
                            title="Bu gider satırını sil"
                          >
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                      {row.bankAmount ? (
                        <div
                          className="w-[110px] shrink-0 flex items-center justify-end gap-1 pr-1 py-1 font-mono text-sky-300 bg-sky-950/20"
                          title={`Bankadan ödendi: ${row.bankAmount} ₺ — mağaza kasası ve kart toplamına girmez`}
                        >
                          <Landmark size={10} className="text-sky-400/80 shrink-0" />
                          <span>{row.bankAmount}</span>
                        </div>
                      ) : (<>
                      <input 
                        type="text" 
                        inputMode="decimal" 
                        placeholder={index === 0 ? "0,00" : ""} 
                        value={row.cash} 
                        readOnly={isExt}
                        title={isExt ? 'Tutar Genel Giderler kaydından gelir; değiştirmek için Giderler sayfasını kullanın' : undefined}
                        onChange={(e) => handleInputChange(row.id, 'cash', e.target.value)} 
                        onBlur={(e) => handleInputBlur(row.id, 'cash', e.target.value)} 
                        className="w-[55px] shrink-0 bg-transparent pr-1 pl-0.5 py-1 text-amber-400 text-right focus:outline-none focus:bg-amber-900/20 border-r border-slate-700 font-mono font-normal placeholder:text-amber-900/40 transition-colors" 
                      />
                      <input 
                        type="text" 
                        inputMode="decimal" 
                        placeholder={index === 0 ? "0,00" : ""} 
                        value={row.card} 
                        readOnly={isExt}
                        title={isExt ? 'Tutar Genel Giderler kaydından gelir; değiştirmek için Giderler sayfasını kullanın' : undefined}
                        onChange={(e) => handleInputChange(row.id, 'card', e.target.value)} 
                        onBlur={(e) => handleInputBlur(row.id, 'card', e.target.value)} 
                        className="w-[55px] shrink-0 bg-transparent pr-1 pl-0.5 py-1 text-purple-400 text-right focus:outline-none focus:bg-amber-900/20 font-mono font-normal placeholder:text-purple-900/40 transition-colors" 
                      />
                      </>)}
                    </div>
                    );
                  })}

                  <div className="pt-1 px-2 pb-0.5 flex justify-start">
                    <button
                      type="button"
                      onClick={() => handleAddEmptyRow(EXPENSE_CATEGORY_ID)}
                      className="text-[10px] text-amber-500/80 hover:text-amber-400 flex items-center gap-1 transition-colors py-0.5 px-1.5 rounded hover:bg-amber-950/30 cursor-pointer"
                      title="Yeni masraf satırı ekle"
                    >
                      <Plus size={11} /> <span>Gider Satırı Ekle</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* GÜNLÜK NOTLAR */}
            <div style={{ animation: 'fadeInUp 0.4s both 0.7s' }} className="bg-[#070b14] border border-slate-700 rounded-lg flex flex-col overflow-hidden shadow-lg w-full relative hover:border-slate-500/50 transition-colors shrink-0">
              <div 
                onClick={() => toggleCategoryCollapse('notes')}
                className={`bg-slate-800/80 px-2.5 py-1.5 flex items-center justify-between text-white text-[11px] font-bold ${isCategoryCollapsed('notes') ? '' : 'border-b border-slate-700'} cursor-pointer select-none hover:bg-slate-750 transition-colors`}
              >
                <div className="flex items-center gap-1.5">
                  <div className="p-0.5 rounded bg-black/20 hover:bg-black/40 transition-transform">
                    {isCategoryCollapsed('notes') ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  </div>
                  <StickyNote size={12} className="text-amber-400" />
                  <span className="truncate">Günün Notları</span>
                  {dailyNotes.trim() && (
                    <span className="px-1.5 py-0.2 bg-amber-500/20 text-amber-300 text-[9px] rounded font-medium shrink-0">Dolu</span>
                  )}
                </div>
              </div>
              {!isCategoryCollapsed('notes') && (
                <textarea 
                  value={dailyNotes} 
                  onChange={(e) => { setDailyNotes(e.target.value); setHasUnsavedChanges(true); setSaveStatus('idle'); }} 
                  disabled={isFetching} 
                  placeholder="Bugüne dair hatırlatmalar, alacaklar, emanetler veya önemli notlar..." 
                  className="w-full bg-transparent p-3 text-slate-300 text-[11px] focus:outline-none resize-y min-h-[120px] custom-scrollbar placeholder:text-slate-600/70 font-sans leading-relaxed disabled:opacity-50 transition-colors focus:bg-slate-900/30" 
                />
              )}
            </div>

            {/* GÜNLÜK BANKA TRANSFERLERİ LİSTESİ */}
            <div style={{ animation: 'fadeInUp 0.4s both 0.8s' }} className="bg-[#070b14] border border-slate-700 rounded-lg flex flex-col overflow-hidden shadow-lg w-full relative hover:border-slate-500/50 transition-colors flex-1 min-h-fit">
              <div 
                onClick={() => toggleCategoryCollapse('transfers')}
                className={`bg-slate-800/80 px-2.5 py-1.5 flex items-center justify-between gap-1.5 text-white text-[11px] font-bold ${isCategoryCollapsed('transfers') ? '' : 'border-b border-slate-700'} shrink-0 cursor-pointer select-none hover:bg-slate-750 transition-colors`}
              >
                <div className="flex items-center gap-1.5">
                  <div className="p-0.5 rounded bg-black/20 hover:bg-black/40 transition-transform">
                    {isCategoryCollapsed('transfers') ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  </div>
                  <ArrowRightLeft size={12} className="text-indigo-400" />
                  <span className="truncate">Günün Banka / Kasa Hareketleri</span>
                </div>
                <span className="bg-slate-900 px-1.5 py-0.5 rounded text-[9px] text-slate-400 border border-slate-700">{transfers.length + cashRegisterTransfers.length} İşlem</span>
              </div>
              
              {!isCategoryCollapsed('transfers') && (
                <div className="flex-1 overflow-y-auto custom-scrollbar p-1.5 flex flex-col relative max-h-[240px]">
                  {cashRegisterTransfers.length > 0 && (
                    <div className="flex flex-col gap-1.5 mb-1.5">
                      {cashRegisterTransfers.map(t => {
                        const isOut = t.direction === 'out'
                        return (
                          <div key={t.id} className="flex justify-between items-center bg-[#0a0f1d] border border-slate-700/50 p-2 rounded-md" title="Kasalar/Bankalar sayfasından yapılan virman. Gider değildir, kârı etkilemez. Düzenlemek için ilgili sayfayı kullanın.">
                            <div className="flex flex-col flex-1 min-w-0 pr-2">
                              <span className="text-[10px] text-slate-200 font-bold truncate flex items-center gap-1.5">
                                {t.counterparty || 'Hesaplar Arası Transfer'}
                                <span className="bg-slate-700/40 text-slate-300 border border-slate-600/50 px-1.5 py-[1px] rounded text-[8px] font-bold uppercase tracking-wider shrink-0">Virman</span>
                              </span>
                              <span className="text-[9px] text-slate-500 truncate mt-0.5">{t.description}</span>
                            </div>
                            <div className="flex flex-col items-end shrink-0">
                              <span className={`text-[9px] font-bold font-mono ${isOut ? 'text-indigo-400' : 'text-amber-400'}`}>{isOut ? 'Kasadan Çıkış' : 'Kasaya Giriş'}</span>
                              <span className={`text-[11px] font-mono font-black ${isOut ? 'text-indigo-400' : 'text-amber-400'}`}>{formatMoney(t.amount, 'TRY').formatted}</span>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                  {transfers.length === 0 && cashRegisterTransfers.length === 0 ? (
                    <div className="flex-1 flex flex-col items-center justify-center p-4 border border-dashed border-slate-700/60 rounded-lg bg-slate-800/10 text-slate-500 shadow-inner m-1">
                       <ArrowRightLeft size={24} className="mb-2 opacity-50 text-slate-400" />
                       <p className="text-[10px] font-bold text-slate-400 text-center">Bugün banka/kasa<br/>işlemi bulunmuyor.</p>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {transfers.map((t, index) => {
                        const bank = activeBanks.find(b => b.id === t.bankId)
                        const isToBank = t.type === 'to_bank'
                        return (
                          <div key={t.id} style={{ animation: 'fadeInUp 0.3s both', animationDelay: `${0.1 + (index * 0.05)}s` }} className="flex justify-between items-center bg-[#0a0f1d] border border-slate-700/50 p-2 rounded-md hover:border-slate-500 transition-colors group">
                            <div className="flex flex-col flex-1 min-w-0 pr-2">
                              <span className="text-[10px] text-slate-200 font-bold truncate flex items-center gap-1.5">
                                {bank?.bank_name}
                                {t.isNew && <span className="bg-amber-500/20 text-amber-400 border border-amber-500/30 px-1.5 py-[1px] rounded text-[8px] font-bold uppercase tracking-wider animate-pulse shrink-0">Bekleyen</span>}
                              </span>
                              <span className="text-[9px] text-slate-500 truncate mt-0.5 flex items-center gap-1">
                                {isToBank ? <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0"></span> : <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"></span>}
                                {t.description || 'Açıklama yok'}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <div className="flex flex-col items-end">
                                <span className={`text-[9px] font-bold font-mono ${isToBank ? 'text-indigo-400' : 'text-amber-400'}`}>
                                  {isToBank ? 'Bankaya' : 'Kasaya'}
                                </span>
                                <span className={`text-[11px] font-mono font-black ${isToBank ? 'text-indigo-400' : 'text-amber-400'}`}>
                                  {formatMoney(t.amount, 'TRY').formatted}
                                </span>
                              </div>
                              <button onClick={() => handleDeleteTransfer(t.id)} className="text-slate-600 hover:text-rose-500 hover:bg-rose-500/10 p-1.5 rounded transition-colors" title="İptal Et">
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

          </div>
        </div>
      </div>

      {/* AYARLAR MODALI */}
      {isSettingsModalOpen && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-[#0a0f1d] border border-slate-700 rounded-xl shadow-2xl w-full max-w-sm flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-slate-900/50 px-4 py-3 flex justify-between items-center border-b border-slate-700">
              <h2 className="text-slate-200 font-bold flex items-center gap-2">
                <Settings size={18} className="text-slate-400" /> Mağaza Z-Raporu Ayarları
              </h2>
              <button onClick={() => setIsSettingsModalOpen(false)} className="text-slate-400 hover:text-white transition-colors">
                <X size={20} />
              </button>
            </div>
            <form onSubmit={saveSettings} className="p-4 flex flex-col gap-4 text-xs">
              
              <div className="flex flex-col gap-1.5">
                <label className="font-bold text-slate-400 uppercase">Mağazanın Bağlı Olduğu Merkez</label>
                <select 
                  value={posSettings.companyId || ''} 
                  onChange={(e) => setPosSettings({ ...posSettings, companyId: e.target.value })} 
                  className="bg-[#070b14] border border-slate-700 text-slate-200 text-sm rounded-lg px-3 py-2.5 focus:outline-none focus:border-indigo-500"
                >
                  <option value="">🌍 Ortak / Bağımsız İşlem</option>
                  <optgroup label="Ticari Şirketler">
                    {companies.filter(c => !c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </optgroup>
                  <optgroup label="Şahsi Merkezler">
                    {companies.filter(c => c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </optgroup>
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="font-bold text-slate-400 uppercase">Mağaza Satışlarının Düşüleceği Depo</label>
                <select 
                  value={posSettings.targetWarehouseId || ''} 
                  onChange={(e) => setPosSettings({ ...posSettings, targetWarehouseId: e.target.value })} 
                  className="bg-[#070b14] border border-slate-700 text-slate-200 text-sm rounded-lg px-3 py-2.5 focus:outline-none focus:border-indigo-500"
                >
                  <option value="">-- Depodan Düşme Kapalı --</option>
                  {warehouses.map(w => (<option key={w.id} value={w.id}>{w.name}</option>))}
                </select>
                <p className="text-[10px] text-slate-500 leading-tight">Bu depo seçildiğinde, POS ekranında açıklama girerken stoğunuzdaki ürünler aranabilir hale gelir.</p>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="font-bold text-slate-400 uppercase">Nakit Satışların Aktarılacağı Kasa</label>
                <select 
                  value={posSettings.targetCashId} 
                  onChange={(e) => setPosSettings({ ...posSettings, targetCashId: e.target.value })} 
                  className="bg-[#070b14] border border-slate-700 text-slate-200 text-sm rounded-lg px-3 py-2.5 focus:outline-none focus:border-indigo-500"
                >
                  <option value="">-- Nakit Aktarımı Kapalı --</option>
                  {activeCashes.map(cash => {
                    const comp = companies.find(c => c.id === cash.company_id)
                    return (
                      <option key={cash.id} value={cash.id}>
                        {cash.name} {comp ? `(${comp.name})` : '(Ortak)'}
                      </option>
                    )
                  })}
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="font-bold text-slate-400 uppercase">K.Kartı Satışların Aktarılacağı Hesap</label>
                <select 
                  value={posSettings.targetBankId} 
                  onChange={(e) => setPosSettings({ ...posSettings, targetBankId: e.target.value })} 
                  className="bg-[#070b14] border border-slate-700 text-slate-200 text-sm rounded-lg px-3 py-2.5 focus:outline-none focus:border-indigo-500"
                >
                  <option value="">-- K.Kartı Aktarımı Kapalı --</option>
                  {activeBanks.map(bank => {
                    const comp = companies.find(c => c.id === bank.company_id)
                    return (
                      <option key={bank.id} value={bank.id}>
                        {bank.bank_name} - {bank.account_name} {comp ? `(${comp.name})` : '(Ortak)'}
                      </option>
                    )
                  })}
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="font-bold text-slate-400 uppercase">Kartlı Giderlerin Düşüleceği Kredi Kartı</label>
                <select 
                  value={posSettings.targetCreditCardId || ''} 
                  onChange={(e) => setPosSettings({ ...posSettings, targetCreditCardId: e.target.value })} 
                  className="bg-[#070b14] border border-slate-700 text-slate-200 text-sm rounded-lg px-3 py-2.5 focus:outline-none focus:border-indigo-500"
                >
                  <option value="">-- K.Kartı Masraf Aktarımı Kapalı --</option>
                  {activeCards.map(c => (<option key={c.id} value={c.id}>{c.name}</option>))}
                </select>
              </div>

              <button type="submit" className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 rounded-lg transition-colors mt-2 active:scale-95 shadow-lg shadow-emerald-900/20">
                Ayarları Kaydet
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TRANSFER MODAL */}
      {isTransferModalOpen && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200" style={{ zIndex: 99999 }}>
          <div className="bg-[#0a0f1d] border border-slate-700 rounded-xl shadow-2xl w-full max-w-md flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
            
            <div className="bg-slate-900/50 px-4 py-3 flex justify-between items-center border-b border-slate-700">
              <h2 className="text-slate-200 font-bold flex items-center gap-2">
                <Landmark size={18} className="text-indigo-400" /> Kasa - Banka İşlemleri
              </h2>
              <button onClick={() => setIsTransferModalOpen(false)} className="text-slate-400 hover:text-white transition-colors">
                <X size={20} />
              </button>
            </div>

            <div className="p-4 flex flex-col gap-4">
              <div className="flex bg-slate-800/50 p-1 rounded-lg border border-slate-700">
                <button 
                  onClick={() => setTransferForm({ ...transferForm, type: 'to_bank' })} 
                  className={`flex-1 py-2 text-xs font-bold rounded-md transition-all ${transferForm.type === 'to_bank' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  Kasadan Bankaya
                </button>
                <button 
                  onClick={() => setTransferForm({ ...transferForm, type: 'from_bank' })} 
                  className={`flex-1 py-2 text-xs font-bold rounded-md transition-all ${transferForm.type === 'from_bank' ? 'bg-amber-600 text-white shadow' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  Bankadan Kasaya
                </button>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-400 uppercase">İşlem Yapılacak Hesap</label>
                  {storeCompanyName && (
                    <span className="text-[10px] text-indigo-400 font-medium bg-indigo-950/50 border border-indigo-500/30 px-2 py-0.5 rounded-full flex items-center gap-1">
                      🏢 {storeCompanyName}
                    </span>
                  )}
                </div>
                {storeCompanyBanks.length === 0 ? (
                  <div className="bg-[#070b14] border border-dashed border-rose-800/60 bg-rose-950/20 text-rose-300 text-xs rounded-lg px-3 py-3 text-center flex flex-col items-center gap-2">
                     <AlertTriangle size={20} className="text-rose-400" />
                     {storeCompanyName ? `${storeCompanyName} şirketine ait bir banka hesabı bulunamadı.` : 'Sistemde yetkili bir banka hesabı bulunmuyor.'}
                  </div>
                ) : (
                  <select 
                    value={transferForm.bankId} 
                    onChange={(e) => setTransferForm({ ...transferForm, bankId: e.target.value })} 
                    className="bg-[#070b14] border border-slate-700 text-slate-200 text-sm rounded-lg px-3 py-2.5 focus:outline-none focus:border-indigo-500"
                  >
                    {storeCompanyBanks.map(bank => (<option key={bank.id} value={bank.id}>{bank.bank_name} - {bank.account_name} ({bank.currency})</option>))}
                  </select>
                )}
              </div>

              <div className="flex gap-3">
                <div className="flex flex-col gap-1.5 flex-1">
                  <label className="text-xs font-bold text-slate-400 uppercase">Tutar (TL)</label>
                  <input 
                    type="text" 
                    inputMode="decimal" 
                    placeholder="0,00" 
                    value={transferForm.amountStr} 
                    onChange={(e) => setTransferForm({ ...transferForm, amountStr: e.target.value })} 
                    onBlur={(e) => { const p = parseValue(e.target.value); if (p > 0) setTransferForm({ ...transferForm, amountStr: p.toLocaleString('tr-TR', { minimumFractionDigits: 2 }) }) }} 
                    className="bg-[#070b14] border border-slate-700 text-emerald-400 font-mono text-sm rounded-lg px-3 py-2.5 focus:outline-none focus:border-indigo-500 text-right transition-colors" 
                  />
                </div>
                <div className="flex flex-col gap-1.5 flex-[2]">
                  <label className="text-xs font-bold text-slate-400 uppercase">Açıklama</label>
                  <input 
                    type="text" 
                    placeholder="Örn: Gün sonu yatırma..." 
                    value={transferForm.description} 
                    onChange={(e) => setTransferForm({ ...transferForm, description: e.target.value })} 
                    className="bg-[#070b14] border border-slate-700 text-slate-200 font-sans text-sm rounded-lg px-3 py-2.5 focus:outline-none focus:border-indigo-500 transition-colors" 
                  />
                </div>
              </div>

              <button 
                onClick={handleAddTransfer} 
                disabled={!transferForm.amountStr || parseValue(transferForm.amountStr) <= 0 || storeCompanyBanks.length === 0} 
                className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-2.5 rounded-lg transition-colors mt-2 active:scale-95"
              >
                Geçici Listeye Ekle
              </button>
            </div>
          </div>
        </div>
      )}

      {/* HIZLI İADE AL MODAL */}
      {isReturnModalOpen && (() => {
        const origVal = parseValue(returnForm.originalPrice)
        const refVal = parseValue(returnForm.refundAmount)
        const deductionVal = origVal > refVal ? (origVal - refVal) : 0
        const deductionPercent = origVal > 0 ? ((deductionVal / origVal) * 100) : 0
        const selectedStock = returnForm.isStockItem ? stocks.find(s => s.id === returnForm.selectedStockId) : null
        const currentStockQty = selectedStock ? selectedStock.quantity : 0
        const qty = Math.max(1, parseInt(returnForm.quantity) || 1)

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-in fade-in duration-200 overflow-y-auto" style={{ zIndex: 99999 }}>
            <div className="bg-[#0a0f1d] border border-slate-700 rounded-xl shadow-2xl w-full max-w-lg flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 my-auto">
              
              {/* MODAL BAŞLIĞI */}
              <div className="bg-slate-900/80 px-4 py-3.5 flex justify-between items-center border-b border-slate-700">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-rose-400">
                    <RotateCcw size={17} />
                  </div>
                  <div>
                    <h2 className="text-slate-100 font-bold text-sm flex items-center gap-2">
                      Hızlı Müşteri İadesi Al
                    </h2>
                    <p className="text-[11px] text-slate-400">Ürünü depoya geri alır, nakit/banka iadesini ve kesintiyi kaydeder.</p>
                  </div>
                </div>
                <button 
                  onClick={() => !isReturnSubmitting && setIsReturnModalOpen(false)} 
                  disabled={isReturnSubmitting}
                  className="text-slate-400 hover:text-white transition-colors p-1 rounded-lg hover:bg-slate-800 disabled:opacity-50"
                >
                  <X size={20} />
                </button>
              </div>

              {/* MODAL İÇERİĞİ */}
              <div className="p-4 flex flex-col gap-4 max-h-[80vh] overflow-y-auto custom-scrollbar">
                
                {/* 1. SEKME SEÇİMİ: STOKLU ÜRÜN VS SERBEST KALEM */}
                <div className="flex bg-slate-900/60 p-1 rounded-lg border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setReturnForm({ ...returnForm, isStockItem: true })}
                    className={`flex-1 py-1.5 text-xs font-bold rounded-md flex items-center justify-center gap-1.5 transition-all ${returnForm.isStockItem ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'}`}
                  >
                    <Package size={14} /> Depodaki Ürünü İade Al
                  </button>
                  <button
                    type="button"
                    onClick={() => setReturnForm({ ...returnForm, isStockItem: false })}
                    className={`flex-1 py-1.5 text-xs font-bold rounded-md flex items-center justify-center gap-1.5 transition-all ${!returnForm.isStockItem ? 'bg-teal-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'}`}
                  >
                    🏷️ Stoksuz / Serbest Kalem
                  </button>
                </div>

                {/* 2. ÜRÜN VE ADET SEÇİMİ */}
                {returnForm.isStockItem ? (
                  <div className="flex flex-col gap-2">
                    <label className="text-xs font-bold text-slate-300 uppercase flex items-center justify-between">
                      <span>İade Alınacak Ürün</span>
                      {activeWarehouse && (
                        <span className="text-[10px] text-indigo-400 font-normal lowercase">🏢 depo: {activeWarehouse.name}</span>
                      )}
                    </label>

                    {selectedStock ? (
                      <div className="flex items-center justify-between bg-slate-900/90 border border-indigo-500/40 rounded-lg p-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Package size={18} className="text-indigo-400 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-200 truncate" title={selectedStock.sku ? `${selectedStock.name} [${selectedStock.sku}]` : selectedStock.name}>{selectedStock.name}</div>
                            <div className="text-[10px] text-slate-400 flex items-center gap-2 mt-0.5">
                              <span>Mevcut Stok: <strong className="text-emerald-400">{currentStockQty}</strong></span>
                              <span>•</span>
                              <span>Yeni Stok: <strong className="text-indigo-400">{currentStockQty + qty}</strong></span>
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setReturnForm({ ...returnForm, selectedStockId: '', customItemName: '' })}
                          className="text-[11px] text-rose-400 hover:text-rose-300 font-bold px-2 py-1 rounded hover:bg-rose-950/30 transition-colors"
                        >
                          Değiştir
                        </button>
                      </div>
                    ) : (
                      <div className="relative">
                        <div className="flex items-center bg-[#070b14] border border-slate-700 rounded-lg px-2.5 py-1.5 focus-within:border-indigo-500 transition-colors">
                          <Search size={14} className="text-slate-500 mr-2 shrink-0" />
                          <input
                            type="text"
                            placeholder="Depodaki ürünü ara (ad veya kod)..."
                            value={returnStockSearch}
                            onChange={(e) => { setReturnStockSearch(e.target.value); setIsReturnStockDropdownOpen(true); }}
                            onFocus={() => setIsReturnStockDropdownOpen(true)}
                            className="w-full bg-transparent text-slate-200 text-xs focus:outline-none placeholder:text-slate-600 font-sans"
                          />
                        </div>

                        {isReturnStockDropdownOpen && (
                          <div className="absolute left-0 right-0 top-full mt-1 bg-[#0a0f1d] border border-slate-700 rounded-lg shadow-xl max-h-48 overflow-y-auto custom-scrollbar z-30 divide-y divide-slate-800">
                            {filteredReturnStocks.length === 0 ? (
                              <div className="p-3 text-center text-xs text-slate-500">Ürün bulunamadı</div>
                            ) : (
                              filteredReturnStocks.map(s => (
                                <div
                                  key={s.id}
                                  onClick={() => handleSelectReturnStock(s)}
                                  className="p-2 hover:bg-slate-800/80 cursor-pointer transition-colors flex items-center justify-between text-xs"
                                >
                                  <div className="min-w-0 pr-2">
                                    <div className="font-semibold text-slate-200 truncate" title={s.sku ? `${s.name} [${s.sku}]` : s.name}>{s.name}</div>
                                    {s.sku && <div className="text-[10px] text-slate-500 font-mono">{s.sku}</div>}
                                  </div>
                                  <div className="shrink-0 text-right">
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">
                                      Stok: {s.quantity}
                                    </span>
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-slate-300 uppercase">İade Edilen Kalem / Açıklama</label>
                    <input
                      type="text"
                      placeholder="Örn: USB Bellek, Özel Servis İşçiliği, HDMI Kablo..."
                      value={returnForm.customItemName}
                      onChange={(e) => setReturnForm({ ...returnForm, customItemName: e.target.value })}
                      className="bg-[#070b14] border border-slate-700 text-slate-200 text-xs rounded-lg px-3 py-2 focus:outline-none focus:border-teal-500 transition-colors font-sans"
                    />
                  </div>
                )}

                {/* ADET GİRİŞİ */}
                <div className="flex items-center gap-3">
                  <div className="flex flex-col gap-1 w-28">
                    <label className="text-xs font-bold text-slate-400 uppercase">İade Adedi</label>
                    <input
                      type="number"
                      min="1"
                      value={returnForm.quantity}
                      onChange={(e) => setReturnForm({ ...returnForm, quantity: e.target.value })}
                      className="bg-[#070b14] border border-slate-700 text-slate-200 text-xs rounded-lg px-3 py-2 focus:outline-none focus:border-indigo-500 text-center font-mono font-bold"
                    />
                  </div>
                  <div className="flex-1 text-[11px] text-slate-400 self-end pb-2">
                    {returnForm.isStockItem && selectedStock ? (
                      <span>Bu işlem depoya <strong className="text-emerald-400">+{qty} adet</strong> stok girişi yapacaktır.</span>
                    ) : (
                      <span>Stoksuz kalem iadesi olduğu için envanter miktarı değişmez.</span>
                    )}
                  </div>
                </div>

                {/* 3. FİNANSAL DETAYLAR VE KESİNTİ HESAPLAYICI */}
                <div className="bg-slate-900/60 border border-slate-800 rounded-lg p-3 flex flex-col gap-3">
                  <div className="text-xs font-bold text-slate-300 uppercase flex items-center justify-between">
                    <span>Finansal İade & Kesinti Hesabı</span>
                    <span className="text-[10px] text-amber-400 font-normal">Komisyonlu / Kesintili İade</span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-bold text-slate-400">
                        Orijinal Satış Tutarı (₺)
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="Örn: 500,00"
                        value={returnForm.originalPrice}
                        onChange={(e) => handleOriginalPriceChange(e.target.value)}
                        className="bg-[#070b14] border border-slate-700 text-slate-200 font-mono font-bold text-xs rounded-lg px-2.5 py-2 text-right focus:outline-none focus:border-indigo-500"
                      />
                      <span className="text-[9px] text-slate-500">Müşterinin ödediği tutar</span>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-bold text-rose-400">
                        İade Edilecek Tutar (₺) *
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="Örn: 450,00"
                        value={returnForm.refundAmount}
                        onChange={(e) => setReturnForm({ ...returnForm, refundAmount: e.target.value })}
                        className="bg-[#070b14] border border-rose-500/50 text-rose-300 font-mono font-bold text-xs rounded-lg px-2.5 py-2 text-right focus:outline-none focus:border-rose-400"
                      />
                      <span className="text-[9px] text-slate-500">Müşteriye geri verilen</span>
                    </div>
                  </div>

                  {/* KESİNTİ / KAZANÇ BİLGİLENDİRME ROZETİ */}
                  {origVal > 0 && deductionVal > 0 ? (
                    <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-lg p-2.5 flex items-center justify-between text-xs animate-in fade-in duration-200">
                      <div className="flex items-center gap-2 text-emerald-300">
                        <TrendingUp size={16} className="text-emerald-400 shrink-0" />
                        <div>
                          <span className="font-bold">Mağaza Kesinti / Kâr Kazancı:</span>
                          <span className="text-[10px] text-emerald-400 block">Kredi kartı/hizmet komisyonu mağazada kalır</span>
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="font-mono font-black text-emerald-400 text-sm">+{formatMoney(deductionVal, 'TRY').formatted}</span>
                        <span className="text-[10px] text-emerald-300 block font-mono">%{deductionPercent.toFixed(1)} kesinti</span>
                      </div>
                    </div>
                  ) : origVal > 0 && refVal === origVal ? (
                    <div className="bg-slate-800/50 border border-slate-700 rounded-lg p-2 flex items-center justify-between text-[11px] text-slate-300">
                      <span>Tam İade (Kesinti uygulanmadan tüm tutar geri ödeniyor)</span>
                      <span className="font-mono text-slate-400">Kesinti: 0,00 ₺</span>
                    </div>
                  ) : refVal > origVal && origVal > 0 ? (
                    <div className="bg-amber-950/30 border border-amber-500/30 rounded-lg p-2 text-[11px] text-amber-300 flex items-center gap-1.5">
                      <AlertTriangle size={14} className="shrink-0 text-amber-400" />
                      <span>İade tutarı, orijinal satış tutarından {formatMoney(refVal - origVal, 'TRY').formatted} daha yüksek!</span>
                    </div>
                  ) : null}
                </div>

                {/* 4. İADE ÖDEME YÖNTEMİ */}
                <div className="flex flex-col gap-2">
                  <label className="text-xs font-bold text-slate-300 uppercase">İade Nereden Ödenecek?</label>
                  
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setReturnForm({ ...returnForm, refundMethod: 'cash' })}
                      className={`p-2.5 rounded-lg border text-left flex flex-col gap-1 transition-all ${returnForm.refundMethod === 'cash' ? 'bg-amber-950/40 border-amber-500 text-amber-300 shadow-sm' : 'bg-slate-900/50 border-slate-800 text-slate-400 hover:border-slate-700'}`}
                    >
                      <div className="flex items-center gap-1.5 font-bold text-xs">
                        <Wallet size={14} /> Nakit (Kasa)
                      </div>
                      <span className="text-[9px] leading-tight text-slate-400">Bugünün gider çekmecesinden nakit çıkışı</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setReturnForm({ ...returnForm, refundMethod: 'card' })}
                      className={`p-2.5 rounded-lg border text-left flex flex-col gap-1 transition-all ${returnForm.refundMethod === 'card' ? 'bg-purple-950/40 border-purple-500 text-purple-300 shadow-sm' : 'bg-slate-900/50 border-slate-800 text-slate-400 hover:border-slate-700'}`}
                    >
                      <div className="flex items-center gap-1.5 font-bold text-xs">
                        <CreditCard size={14} /> K.Kartı / POS
                      </div>
                      <span className="text-[9px] leading-tight text-slate-400">Gider kutusuna kartlı masraf olarak yansır</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setReturnForm(prev => ({
                        ...prev,
                        refundMethod: 'bank',
                        bankId: prev.bankId && storeCompanyBanks.some(b => b.id === prev.bankId) ? prev.bankId : (storeCompanyBanks[0]?.id || '')
                      }))}
                      className={`p-2.5 rounded-lg border text-left flex flex-col gap-1 transition-all ${returnForm.refundMethod === 'bank' ? 'bg-indigo-950/40 border-indigo-500 text-indigo-300 shadow-sm' : 'bg-slate-900/50 border-slate-800 text-slate-400 hover:border-slate-700'}`}
                    >
                      <div className="flex items-center gap-1.5 font-bold text-xs">
                        <Landmark size={14} /> Banka EFT
                      </div>
                      <span className="text-[9px] leading-tight text-slate-400">Banka hesabından doğrudan çıkış kaydı</span>
                    </button>
                  </div>

                  {returnForm.refundMethod === 'bank' && (
                    <div className="flex flex-col gap-1.5 mt-1 bg-slate-900/70 p-2.5 rounded-lg border border-slate-800">
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-bold text-indigo-400 uppercase">Çıkış Yapılacak Banka Hesabı</label>
                        {storeCompanyName && (
                          <span className="text-[9px] text-slate-400 font-medium">({storeCompanyName})</span>
                        )}
                      </div>
                      {storeCompanyBanks.length === 0 ? (
                        <div className="text-xs text-rose-400 py-1">
                          {storeCompanyName ? `${storeCompanyName} şirketine ait banka hesabı yok.` : 'Banka hesabı bulunamadı.'}
                        </div>
                      ) : (
                        <select
                          value={returnForm.bankId}
                          onChange={(e) => setReturnForm({ ...returnForm, bankId: e.target.value })}
                          className="bg-[#070b14] border border-slate-700 text-slate-200 text-xs rounded-lg px-2.5 py-2 focus:outline-none focus:border-indigo-500"
                        >
                          {storeCompanyBanks.map(b => (
                            <option key={b.id} value={b.id}>{b.bank_name} - {b.account_name} ({b.currency})</option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}
                </div>

                {/* 5. AÇIKLAMA / NOT */}
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-bold text-slate-400 uppercase">İade Nedeni / Açıklama (Opsiyonel)</label>
                  <input
                    type="text"
                    placeholder="Örn: Müşteri kartla almıştı, nakit iade verildi / kutu açılmamış..."
                    value={returnForm.notes}
                    onChange={(e) => setReturnForm({ ...returnForm, notes: e.target.value })}
                    className="bg-[#070b14] border border-slate-700 text-slate-200 text-xs rounded-lg px-3 py-2 focus:outline-none focus:border-indigo-500 font-sans"
                  />
                </div>

                {/* 6. ÖZET İŞLEM BİLGİSİ */}
                {refVal > 0 && (
                  <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-xs flex flex-col gap-1.5">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">İşlem Özeti:</span>
                    <div className="flex justify-between items-center text-slate-300">
                      <span>• Depo Girişi:</span>
                      <span className="font-bold text-emerald-400">
                        {returnForm.isStockItem ? `+${qty} Adet ${selectedStock?.name || 'Ürün'}` : 'Stok kartı etkilenmez'}
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-slate-300">
                      <span>• Finansal Çıkış:</span>
                      <span className="font-bold text-rose-400 font-mono">
                        -{formatMoney(refVal, 'TRY').formatted} ({returnForm.refundMethod === 'cash' ? 'Bugünün Kasasından' : returnForm.refundMethod === 'card' ? 'Kredi Kartı Masraf' : 'Banka Hesabından'})
                      </span>
                    </div>
                    {deductionVal > 0 && (
                      <div className="flex justify-between items-center text-slate-300 border-t border-slate-800 pt-1">
                        <span>• Mağaza Komisyon Kârı:</span>
                        <span className="font-bold text-emerald-400 font-mono">+{formatMoney(deductionVal, 'TRY').formatted}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* MODAL AKSİYON BUTONLARI */}
              <div className="bg-slate-900/80 px-4 py-3 border-t border-slate-800 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsReturnModalOpen(false)}
                  disabled={isReturnSubmitting}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-lg transition-colors disabled:opacity-50"
                >
                  Vazgeç
                </button>
                <button
                  type="button"
                  onClick={handleExecuteReturn}
                  disabled={isReturnSubmitting || refVal <= 0 || (returnForm.isStockItem && !returnForm.selectedStockId) || (!returnForm.isStockItem && !returnForm.customItemName.trim())}
                  className="px-5 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold rounded-lg transition-all flex items-center gap-2 active:scale-95 shadow-lg shadow-rose-900/30"
                >
                  {isReturnSubmitting ? (
                    <><Loader2 size={14} className="animate-spin" /> İade Kaydediliyor...</>
                  ) : (
                    <><RotateCcw size={14} /> İadeyi Onayla & Kaydet</>
                  )}
                </button>
              </div>

            </div>
          </div>
        )
      })()}

      {/* Global CSS Animasyon Desteği */}
      <style jsx global>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(15px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes fadeInDown {
          from { opacity: 0; transform: translateY(-15px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </div>
  )
}