'use client'

import { useEffect, useState, useMemo } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompany } from '@/lib/company-context'
import { formatMoney, CARD_COLORS, parseAccountColor, formatAccountColor, sortBankAccounts, sortCreditCards } from '@/lib/utils'
import toast, { Toaster } from 'react-hot-toast'
import { Landmark, Plus, Trash2, X, Edit3, Search, Hash, ArrowRightLeft, Wallet, Building, Home, Globe, AlertTriangle, RefreshCw, CheckCircle, Percent, Calendar as CalendarIcon, Clock, TrendingUp, TrendingDown, Calculator, Sparkles, CreditCard, FileSpreadsheet, FileDown, Palette, GripVertical, ChevronUp, ChevronDown } from 'lucide-react'
import BankStatementExportModal from '@/components/BankStatementExportModal'

type Company = { id: string; name: string; is_personal: boolean }
type BankAccount = { id: string; bank_name: string; account_name: string; iban: string; balance: number; kmh_limit?: number; currency: 'TRY' | 'USD' | 'EUR'; company_id?: string | null; account_color?: string; is_investment?: boolean; sort_order?: number | null; company?: { name: string; is_personal: boolean } }
type BankTransaction = { id: string; bank_account_id: string; company_id?: string | null; tx_date: string; description: string; tx_type: 'in' | 'out'; amount: number; currency: string; exchange_rate: number; is_transfer: boolean; running_balance?: number; transfer_id?: string; status?: string; company?: { name: string; is_personal: boolean } }
type CashRegister = { id: string; name: string; balance: number; currency: string; company_id?: string | null }
type CardDetail = { id: string; name: string; card_limit: number; current_debt: number; card_color?: string | null; company_id?: string | null; company?: { name: string; is_personal: boolean } }

function getLocalTodayISO() { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}` }
function formatDateTR(dateStr: string) { if (!dateStr) return ''; const parts = dateStr.split('-'); if (parts.length === 3) return `${parts[2]}.${parts[1]}.${parts[0]}`; return dateStr }

import { logActivity } from '@/lib/audit'

export default function BankAccountsPage() {
  const { matchesCompany, selectedCompanyId } = useCompany()
  const [companies, setCompanies] = useState<Company[]>([])
  const [banks, setBanks] = useState<BankAccount[]>([])
  const [cashes, setCashes] = useState<CashRegister[]>([])
  const [cards, setCards] = useState<CardDetail[]>([])
  const [selectedBankId, setSelectedBankId] = useState<string | null>(null)
  const [transactions, setTransactions] = useState<BankTransaction[]>([])
  const [searchTerm, setSearchTerm] = useState('')

  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [bankName, setBankName] = useState('')
  const [accountName, setAccountName] = useState('')
  const [iban, setIban] = useState('')
  const [currency, setCurrency] = useState<'TRY' | 'USD' | 'EUR'>('TRY')
  const [bankCompanyId, setBankCompanyId] = useState('common')
  const todayISO = getLocalTodayISO()
  const [openingBalance, setOpeningBalance] = useState('')
  const [openingDate, setOpeningDate] = useState(todayISO)
  const [kmhLimit, setKmhLimit] = useState('')
  const [availableKmhInput, setAvailableKmhInput] = useState('')
  const [oldOpeningSigned, setOldOpeningSigned] = useState(0)
  const [isInvestment, setIsInvestment] = useState(false)
  const [accountColor, setAccountColor] = useState<string>(CARD_COLORS[0].value)

  // Günlük Faiz / Getiri Modalı State'leri
  const [isInterestModalOpen, setIsInterestModalOpen] = useState(false)
  const [interestDate, setInterestDate] = useState(todayISO)
  const [interestAmount, setInterestAmount] = useState('')
  const [interestDesc, setInterestDesc] = useState('')
  const [interestAnnualRate, setInterestAnnualRate] = useState('')
  const [interestDays, setInterestDays] = useState('1')
  const [withholdingTaxRate, setWithholdingTaxRate] = useState('10')

  const [txDate, setTxDate] = useState(todayISO)
  const [txCompanyId, setTxCompanyId] = useState('common')
  const [txDesc, setTxDesc] = useState('')
  const [txType, setTxType] = useState<'in' | 'out'>('in')
  const [txAmount, setTxAmount] = useState('')

  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false)
  const [transferDate, setTransferDate] = useState(todayISO)
  const [transferCompanyId, setTransferCompanyId] = useState('common')
  const [transferTarget, setTransferTarget] = useState('') 
  const [transferAmount, setTransferAmount] = useState('')
  const [transferRate, setTransferRate] = useState('1')
  const [transferTargetAmount, setTransferTargetAmount] = useState('')
  const [targetCurrency, setTargetCurrency] = useState('TRY')

  // Transaction Edit Modal States
  const [isTxEditModalOpen, setIsTxEditModalOpen] = useState(false)
  const [editingTx, setEditingTx] = useState<BankTransaction | null>(null)
  const [editTxDate, setEditTxDate] = useState('')
  const [editTxBankAccountId, setEditTxBankAccountId] = useState('')
  const [editTxCompanyId, setEditTxCompanyId] = useState('common')
  const [editTxType, setEditTxType] = useState<'in' | 'out'>('in')
  const [editTxDesc, setEditTxDesc] = useState('')
  const [editTxAmount, setEditTxAmount] = useState('')
  const [editTxStatus, setEditTxStatus] = useState<string>('completed')
  const [isEditingTransfer, setIsEditingTransfer] = useState(false)
  const [pairedTxInfo, setPairedTxInfo] = useState<{ type: 'bank' | 'cash' | 'card'; id: string; targetId: string; name: string; amount: number; currency: string } | null>(null)
  const [editTargetAmount, setEditTargetAmount] = useState('')

  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean; title: string; message: string; confirmText: string; cancelText: string; isDanger: boolean; onConfirm: () => void;
  }>({ isOpen: false, title: '', message: '', confirmText: '', cancelText: '', isDanger: false, onConfirm: () => {} })

  const [isCollectModalOpen, setIsCollectModalOpen] = useState(false)
  const [collectingTx, setCollectingTx] = useState<BankTransaction | null>(null)
  const [commissionAmount, setCommissionAmount] = useState('')
  const [collectDate, setCollectDate] = useState(todayISO)
  const [isCollecting, setIsCollecting] = useState(false)
  const [txSearchTerm, setTxSearchTerm] = useState('')
  const [txPeriodFilter, setTxPeriodFilter] = useState<'all' | 'this_month' | 'last_month' | 'custom'>('all')
  const [txStartDate, setTxStartDate] = useState('')
  const [txEndDate, setTxEndDate] = useState('')
  const [isExportModalOpen, setIsExportModalOpen] = useState(false)
  const [draggedBankId, setDraggedBankId] = useState<string | null>(null)
  const [dragOverBankId, setDragOverBankId] = useState<string | null>(null)

  useEffect(() => { fetchCompanies(); fetchBanks(); fetchCashes(); fetchCards() }, [])
  useEffect(() => { 
    if (selectedBankId) {
      fetchTransactions(selectedBankId);
      setTxSearchTerm('');
      setTxPeriodFilter('all');
      setTxStartDate('');
      setTxEndDate('');
    } else {
      setTransactions([])
    }
  }, [selectedBankId])

  async function fetchCompanies() { const { data } = await supabase.from('companies').select('*').order('name', { ascending: true }); setCompanies(data || []) }
  async function fetchBanks() { 
    const { data } = await supabase.from('bank_accounts').select('*, company:companies(name, is_personal)').order('bank_name', { ascending: true }); 
    const mapped = (data || []).map(b => {
      const parsed = parseAccountColor(b.account_color);
      return {
        ...b,
        account_color: parsed.color,
        is_investment: Boolean(parsed.isInvestment || (b as any).is_investment),
        sort_order: parsed.sortOrder
      };
    });
    const sorted = sortBankAccounts(mapped);
    setBanks(sorted); 
    if (sorted.length > 0 && !selectedBankId) setSelectedBankId(sorted[0].id) 
  }

  async function persistBankOrder(newBanks: BankAccount[]) {
    const updated = newBanks.map((b, idx) => ({ ...b, sort_order: idx }))
    setBanks(updated)
    try {
      await Promise.all(
        updated.map((b, idx) => {
          const rawColor = formatAccountColor(b.account_color || CARD_COLORS[0].value, Boolean(b.is_investment), idx)
          return supabase.from('bank_accounts').update({ account_color: rawColor }).eq('id', b.id)
        })
      )
      toast.success('Hesap sıralaması kaydedildi', { id: 'bank-sort-toast', duration: 1500 })
    } catch (err: any) {
      toast.error('Sıralama kaydedilemedi: ' + err.message)
    }
  }

  function handleBankDragStart(e: React.DragEvent, id: string) {
    if (searchTerm.trim()) return
    setDraggedBankId(id)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', id)
  }

  function handleBankDragOver(e: React.DragEvent, targetId: string) {
    if (searchTerm.trim()) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (targetId !== dragOverBankId) setDragOverBankId(targetId)
  }

  function handleBankDrop(e: React.DragEvent, targetId: string) {
    if (searchTerm.trim()) return
    e.preventDefault()
    const sourceId = draggedBankId || e.dataTransfer.getData('text/plain')
    setDraggedBankId(null)
    setDragOverBankId(null)
    if (!sourceId || sourceId === targetId) return
    const fromIdx = banks.findIndex(b => b.id === sourceId)
    const toIdx = banks.findIndex(b => b.id === targetId)
    if (fromIdx === -1 || toIdx === -1) return
    const copy = [...banks]
    const [moved] = copy.splice(fromIdx, 1)
    copy.splice(toIdx, 0, moved)
    persistBankOrder(copy)
  }

  function handleBankDragEnd() {
    setDraggedBankId(null)
    setDragOverBankId(null)
  }

  function moveBankStep(id: string, direction: 'up' | 'down', e: React.MouseEvent) {
    e.stopPropagation()
    const idx = banks.findIndex(b => b.id === id)
    if (idx === -1) return
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1
    if (targetIdx < 0 || targetIdx >= banks.length) return
    const copy = [...banks]
    const [moved] = copy.splice(idx, 1)
    copy.splice(targetIdx, 0, moved)
    persistBankOrder(copy)
  }
  async function fetchCashes() { const { data } = await supabase.from('cash_registers').select('*'); setCashes(data || []) }
  async function fetchCards() { const { data } = await supabase.from('credit_cards').select('*, company:companies(name, is_personal)').order('name', { ascending: true }); setCards(sortCreditCards(data || [])) }
  async function fetchTransactions(bankId: string) { 
    const { data } = await supabase.from('bank_transactions')
      .select('*, company:companies(name, is_personal)')
      .eq('bank_account_id', bankId)
      .order('tx_date', { ascending: false })
      .order('created_at', { ascending: false }); 

    const sorted = (data || []).sort((a: any, b: any) => {
      // Açılış Bakiyesi / Devir kaydı tarihten bağımsız olarak her zaman en altta (ilk başlangıç noktası olarak) yer almalı
      const aOpen = a.description === 'Açılış Bakiyesi / Devir' || a.description === 'Dönem Başı Devir Borcu';
      const bOpen = b.description === 'Açılış Bakiyesi / Devir' || b.description === 'Dönem Başı Devir Borcu';
      if (aOpen && !bOpen) return 1;
      if (!aOpen && bOpen) return -1;
      if (a.tx_date !== b.tx_date) {
        return b.tx_date.localeCompare(a.tx_date);
      }
      return (b.created_at || '').localeCompare(a.created_at || '');
    });

    setTransactions(sorted) 
  }

  function getModalNonOpeningBalance() {
    if (!editingId) return 0
    const editingBankObj = banks.find(b => b.id === editingId)
    return editingBankObj ? Number(editingBankObj.balance || 0) - oldOpeningSigned : 0
  }

  function getModalUsedKmh(openBalStr: string) {
    const resultingBal = getModalNonOpeningBalance() + (parseFloat(openBalStr) || 0)
    return resultingBal < 0 ? Math.abs(resultingBal) : 0
  }

  function handleOpeningBalanceChange(val: string) {
    setOpeningBalance(val)
    const lim = parseFloat(kmhLimit) || 0
    if (lim > 0) {
      const used = getModalUsedKmh(val)
      const avail = Math.max(0, Math.round((lim - used) * 100) / 100)
      setAvailableKmhInput(avail.toString())
    }
  }

  function handleKmhLimitChange(val: string) {
    setKmhLimit(val)
    if (val === '') {
      setAvailableKmhInput('')
    } else {
      const lim = Math.max(0, parseFloat(val) || 0)
      const used = getModalUsedKmh(openingBalance)
      const avail = Math.max(0, Math.round((lim - used) * 100) / 100)
      setAvailableKmhInput(avail.toString())
    }
  }

  function handleAvailableKmhChange(val: string) {
    setAvailableKmhInput(val)
    if (val === '') {
      setKmhLimit('')
    } else {
      const avail = Math.max(0, parseFloat(val) || 0)
      const used = getModalUsedKmh(openingBalance)
      const totalLim = Math.round((avail + used) * 100) / 100
      setKmhLimit(totalLim > 0 ? totalLim.toString() : '')
    }
  }

  function openAddModal() { 
    setEditingId(null); setBankName(''); setAccountName(''); setIban('TR'); setCurrency('TRY'); 
    const defaultComp = (selectedCompanyId !== 'all' && selectedCompanyId !== 'multiple') ? selectedCompanyId : 'common';
    setBankCompanyId(defaultComp); setOpeningBalance(''); setOldOpeningSigned(0); setKmhLimit(''); setAvailableKmhInput(''); setOpeningDate(todayISO); setIsInvestment(false); setIsModalOpen(true) 
  }

  async function openEditModal(bank: BankAccount, e: React.MouseEvent) { 
    e.stopPropagation(); 
    setEditingId(bank.id); 
    setBankName(bank.bank_name); 
    setAccountName(bank.account_name); 
    setIban(bank.iban || 'TR'); 
    setCurrency(bank.currency as any); 
    setBankCompanyId(bank.company_id || 'common'); 
    const parsed = parseAccountColor(bank.account_color);
    setAccountColor(parsed.color);
    setIsInvestment(Boolean(parsed.isInvestment || bank.is_investment));
    const initKmh = Number(bank.kmh_limit || 0);
    const initUsed = Number(bank.balance || 0) < 0 ? Math.abs(Number(bank.balance || 0)) : 0;
    setKmhLimit(initKmh > 0 ? initKmh.toString() : '');
    setAvailableKmhInput(initKmh > 0 ? Math.max(0, Math.round((initKmh - initUsed) * 100) / 100).toString() : '');
    setOpeningBalance(''); 
    setOldOpeningSigned(0);
    setIsModalOpen(true);

    const { data: txs } = await supabase.from('bank_transactions')
       .select('amount, tx_date, tx_type').eq('bank_account_id', bank.id).eq('description', 'Açılış Bakiyesi / Devir').limit(1);
    
    if (txs && txs.length > 0) {
      const signedAmount = txs[0].tx_type === 'out' ? -Math.abs(Number(txs[0].amount)) : Number(txs[0].amount);
      setOpeningBalance(signedAmount.toString());
      setOldOpeningSigned(signedAmount);
      setOpeningDate(txs[0].tx_date || todayISO);
    } else {
      setOpeningBalance('0');
      setOldOpeningSigned(0);
      setOpeningDate(todayISO);
    }
  }

  function openInterestModal() {
    if (!selectedBank) return
    setInterestDate(todayISO)
    setInterestAmount('')
    setInterestAnnualRate('')
    setInterestDays('1')
    setWithholdingTaxRate('10')
    setInterestDesc(`Günlük Faiz Geliri (${formatDateTR(todayISO)})`)
    setIsInterestModalOpen(true)
  }

  function calculateEstimatedInterest(bal: number, rateStr: string, daysStr: string, taxStr: string) {
    const rate = parseFloat(rateStr) || 0
    const days = parseInt(daysStr, 10) || 1
    const tax = parseFloat(taxStr) || 0
    if (bal <= 0 || rate <= 0) return { gross: 0, taxAmount: 0, net: 0 }
    const gross = bal * (rate / 100) * (days / 365)
    const taxAmount = gross * (tax / 100)
    const net = gross - taxAmount
    return { gross, taxAmount, net }
  }

  async function handleSaveInterest(e: React.FormEvent) {
    e.preventDefault()
    const amt = parseFloat(interestAmount)
    if (!amt || amt <= 0 || !selectedBankId || !selectedBank) {
      toast.error('Lütfen geçerli bir faiz tutarı giriniz.')
      return
    }
    const finalCompId = selectedBank.company_id || null
    const desc = interestDesc || `Günlük Faiz Geliri (${formatDateTR(interestDate)})`

    try {
      const payload = {
        bank_account_id: selectedBankId,
        company_id: finalCompId,
        tx_date: interestDate || todayISO,
        description: desc,
        tx_type: 'in',
        amount: amt,
        currency: selectedBank.currency,
        exchange_rate: 1,
        is_transfer: false,
        status: 'completed'
      }

      const { data, error } = await supabase.from('bank_transactions').insert([payload]).select().single()
      if (error) throw error

      await recalculateAbsoluteBankBalance(selectedBankId)

      await logActivity(
        'bank_tx',
        'INSERT',
        `Günlük Faiz Geliri Eklendi: ${desc} (+${amt} ${selectedBank.currency})`,
        data.id,
        amt,
        selectedBank.currency,
        { previous_balance: selectedBank.balance },
        data,
        finalCompId
      )

      toast.success(`${formatMoney(amt, selectedBank.currency).formatted} faiz geliri hesaba eklendi!`)
      setIsInterestModalOpen(false)
      fetchTransactions(selectedBankId)
      fetchBanks()
    } catch (err: any) {
      toast.error('Faiz kaydedilemedi: ' + err.message)
    }
  }

  async function recalculateAbsoluteBankBalance(bankId: string) {
    const { data: txs } = await supabase.from('bank_transactions').select('amount, tx_type, status').eq('bank_account_id', bankId)
    let absoluteBal = 0
    txs?.forEach(t => { 
      if (t.status !== 'pending') {
        absoluteBal += t.tx_type === 'in' ? Number(t.amount) : -Number(t.amount) 
      }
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
      if (t.tx_type === 'expense') {
        absoluteDebt += Number(t.amount)
      } else {
        absoluteDebt -= Number(t.amount)
      }
    })
    await supabase.from('credit_cards').update({ current_debt: absoluteDebt }).eq('id', cardId)
  }

  async function handleSaveBank(e: React.FormEvent) {
    e.preventDefault(); if (!bankName || !accountName) return
    const finalCompId = bankCompanyId === 'common' ? null : bankCompanyId
    const initialBalance = parseFloat(openingBalance) || 0
    const finalKmhLimit = Math.max(0, parseFloat(kmhLimit) || 0)
    
    try {
      if (editingId) { 
        const oldBank = banks.find(b => b.id === editingId)
        
        const { data: oldTxs } = await supabase.from('bank_transactions')
           .select('*').eq('bank_account_id', editingId).eq('description', 'Açılış Bakiyesi / Devir').limit(1);
        
        const oldTx = oldTxs && oldTxs.length > 0 ? oldTxs[0] : null;

        if (oldTx) {
           if (initialBalance === 0) {
              await supabase.from('bank_transactions').delete().eq('id', oldTx.id);
           } else {
              const targetTxType = initialBalance < 0 ? 'out' : 'in';
              const targetAmount = Math.abs(initialBalance);
              await supabase.from('bank_transactions').update({ 
                tx_type: targetTxType,
                amount: targetAmount,
                company_id: finalCompId,
                tx_date: openingDate || oldTx.tx_date || todayISO 
              }).eq('id', oldTx.id);
           }
        } else if (initialBalance !== 0) {
           const targetTxType = initialBalance < 0 ? 'out' : 'in';
           const targetAmount = Math.abs(initialBalance);
           const txPayload = { bank_account_id: editingId, company_id: finalCompId, tx_date: openingDate || todayISO, description: 'Açılış Bakiyesi / Devir', tx_type: targetTxType, amount: targetAmount, currency: currency, exchange_rate: 1, is_transfer: false, status: 'completed' }
           await supabase.from('bank_transactions').insert([txPayload]);
        }

        const formattedColor = formatAccountColor(accountColor, isInvestment, oldBank?.sort_order)
        const payload = { bank_name: bankName, account_name: accountName, iban, currency, company_id: finalCompId, account_color: formattedColor, kmh_limit: finalKmhLimit }
        await supabase.from('bank_accounts').update(payload).eq('id', editingId); 
        await recalculateAbsoluteBankBalance(editingId); 
        
        await logActivity('bank', 'UPDATE', `Banka hesabı güncellendi: ${bankName}`, editingId, 0, currency, oldBank, payload, finalCompId)
        toast.success('Hesap başarıyla güncellendi.')

        if (selectedBankId === editingId) fetchTransactions(editingId);
      } 
      else { 
        const formattedColor = formatAccountColor(accountColor, isInvestment, banks.length)
        const payload = { bank_name: bankName, account_name: accountName, iban, currency, company_id: finalCompId, balance: 0, account_color: formattedColor, kmh_limit: finalKmhLimit } 
        const { data, error } = await supabase.from('bank_accounts').insert([payload]).select().single(); 
        if (error) throw error;
        await logActivity('bank', 'INSERT', `Yeni banka hesabı açıldı: ${bankName}`, data.id, 0, currency, null, data, finalCompId)
        
        if (initialBalance !== 0) {
           const targetTxType = initialBalance < 0 ? 'out' : 'in'
           const targetAmount = Math.abs(initialBalance)
           const txPayload = { bank_account_id: data.id, company_id: finalCompId, tx_date: openingDate || todayISO, description: 'Açılış Bakiyesi / Devir', tx_type: targetTxType, amount: targetAmount, currency: currency, exchange_rate: 1, is_transfer: false, status: 'completed' }
           const { data: txData, error: txErr } = await supabase.from('bank_transactions').insert([txPayload]).select().single()
           if (!txErr && txData) {
             await logActivity('bank_tx', 'INSERT', `Açılış Bakiyesi: ${bankName} (${initialBalance < 0 ? 'Eksi / KMH Devir' : 'Artı Devir'})`, txData.id, targetAmount, currency, null, txData, finalCompId)
           }
        }

        await recalculateAbsoluteBankBalance(data.id); 
        toast.success('Yeni banka hesabı oluşturuldu.')
      }
      setIsModalOpen(false); fetchBanks()
    } catch (err: any) { toast.error('Kaydedilemedi: ' + err.message) }
  }

  function handleDeleteBank(id: string, e: React.MouseEvent) { 
    e.stopPropagation(); 
    setConfirmDialog({
      isOpen: true,
      title: 'Hesabı Sil',
      message: 'Bu banka hesabını silmek istediğinize emin misiniz? Hesap silindiğinde içindeki tüm işlem geçmişi de kaybolacaktır!',
      confirmText: 'Evet, Sil',
      cancelText: 'Vazgeç',
      isDanger: true,
      onConfirm: async () => {
        setConfirmDialog(prev => ({ ...prev, isOpen: false }))
        try {
          const bankToDelete = banks.find(b => b.id === id)
          await supabase.from('bank_accounts').delete().eq('id', id); 
          await logActivity('bank', 'DELETE', `Banka hesabı silindi: ${bankToDelete?.bank_name}`, id, bankToDelete?.balance, bankToDelete?.currency, bankToDelete, null, bankToDelete?.company_id)
          toast.success('Banka hesabı başarıyla silindi.')
          if (selectedBankId === id) setSelectedBankId(null); 
          fetchBanks()
        } catch (err: any) { toast.error('Silme başarısız: ' + err.message) }
      }
    })
  }

  async function handleAddTransaction(e: React.FormEvent) {
    e.preventDefault(); const amountNum = parseFloat(txAmount); if (!amountNum || !selectedBankId || !txCompanyId) return
    const currentBank = banks.find(b => b.id === selectedBankId); if (!currentBank) return
    const finalCompId = txCompanyId === 'common' ? null : txCompanyId
    const desc = txDesc || (txType === 'in' ? 'Para Girişi' : 'Para Çıkışı')

    try {
      const payload = { 
        bank_account_id: selectedBankId, company_id: finalCompId, tx_date: txDate, description: desc, tx_type: txType, amount: amountNum, currency: currentBank.currency, exchange_rate: 1, is_transfer: false, status: 'completed'
      }
      
      const { data, error: txErr } = await supabase.from('bank_transactions').insert([payload]).select().single()
      if (txErr) throw txErr
      
      await recalculateAbsoluteBankBalance(selectedBankId);

      await logActivity('bank_tx', 'INSERT', `Banka hareketi (${txType === 'in' ? 'Giriş' : 'Çıkış'}): ${desc}`, data.id, amountNum, currentBank.currency, { previous_balance: currentBank.balance }, { ...data }, finalCompId)

      toast.success(txType === 'in' ? 'Para girişi eklendi.' : 'Para çıkışı işlendi.')
      setTxDesc(''); setTxAmount(''); fetchTransactions(selectedBankId); fetchBanks()
    } catch (err: any) { toast.error('İşlem kaydedilemedi: ' + err.message) }
  }

  const handleTransferTargetSelect = (val: string) => {
    setTransferTarget(val); const currentBank = banks.find(b => b.id === selectedBankId); if (!currentBank) return
    let newTargetCurr = 'TRY'
    if (val) { 
      const [tType, tId] = val.split('|'); 
      if (tType === 'bank') newTargetCurr = banks.find(x => x.id === tId)?.currency || 'TRY'; 
      else if (tType === 'cash') newTargetCurr = cashes.find(x => x.id === tId)?.currency || 'TRY';
      else if (tType === 'card') {
        newTargetCurr = 'TRY';
        const c = cards.find(x => x.id === tId);
        if (c?.company_id && transferCompanyId === 'common') {
          setTransferCompanyId(c.company_id);
        }
      }
    }
    setTargetCurrency(newTargetCurr)
    const s = parseFloat(transferAmount) || 0; const r = parseFloat(transferRate) || 1
    if (currentBank.currency !== newTargetCurr) { if (currentBank.currency === 'TRY') setTransferTargetAmount((s / r).toFixed(2)); else setTransferTargetAmount((s * r).toFixed(2)) } else setTransferTargetAmount(transferAmount)
  }

  const handleTransferAmountChange = (val: string) => {
    setTransferAmount(val); const currentBank = banks.find(b => b.id === selectedBankId); if (!currentBank) return
    const s = parseFloat(val) || 0; const r = parseFloat(transferRate) || 1
    if (currentBank.currency !== targetCurrency) { if (currentBank.currency === 'TRY') setTransferTargetAmount((s / r).toFixed(2)); else setTransferTargetAmount((s * r).toFixed(2)) } else setTransferTargetAmount(val)
  }

  const handleTransferRateChange = (val: string) => {
    setTransferRate(val); const currentBank = banks.find(b => b.id === selectedBankId); if (!currentBank) return
    const s = parseFloat(transferAmount) || 0; const r = parseFloat(val) || 1
    if (currentBank.currency !== targetCurrency) { if (currentBank.currency === 'TRY') setTransferTargetAmount((s / r).toFixed(2)); else setTransferTargetAmount((s * r).toFixed(2)) }
  }

  const handleTransferTargetAmountChange = (val: string) => {
    setTransferTargetAmount(val); const currentBank = banks.find(b => b.id === selectedBankId); if (!currentBank) return
    const s = parseFloat(transferAmount) || 0; const t = parseFloat(val) || 0
    if (s > 0 && t > 0 && currentBank.currency !== targetCurrency) { if (currentBank.currency === 'TRY') setTransferRate((s / t).toFixed(4)); else setTransferRate((t / s).toFixed(4)) }
  }

  async function handleSaveTransfer(e: React.FormEvent) {
    e.preventDefault()
    const amountOut = parseFloat(transferAmount); const rate = parseFloat(transferRate) || 1; const amountIn = parseFloat(transferTargetAmount) || amountOut
    if (!amountOut || !selectedBankId || !transferTarget || !transferCompanyId) return
    const currentBank = banks.find(b => b.id === selectedBankId); if (!currentBank) return
    const [tType, tId] = transferTarget.split('|')
    const trfId = `TRF-${Date.now()}-${Math.floor(Math.random() * 1000)}`
    const finalCompId = transferCompanyId === 'common' ? null : transferCompanyId

    try {
      const isCardTransfer = tType === 'card'
      const targetCard = isCardTransfer ? cards.find(c => c.id === tId) : null
      const outDesc = isCardTransfer
        ? `Kredi Kartı Ekstre Ödemesi: ${targetCard?.name || 'Kredi Kartı'}`
        : 'Hesaplar Arası Transfer Çıkışı'

      const outPayload = { bank_account_id: selectedBankId, company_id: finalCompId, tx_date: transferDate || todayISO, description: outDesc, tx_type: 'out', amount: amountOut, currency: currentBank.currency, exchange_rate: rate, is_transfer: true, transfer_id: trfId, status: 'completed' }
      const { data: outTxData, error: txErr1 } = await supabase.from('bank_transactions').insert([outPayload]).select().single()
      if (txErr1) throw txErr1
      
      await recalculateAbsoluteBankBalance(selectedBankId)

      let targetName = ''
      let targetEntityData = null

      if (tType === 'bank') {
        const targetBank = banks.find(b => b.id === tId); if (!targetBank) throw new Error('Hedef banka bulunamadı')
        targetName = targetBank.bank_name
        
        const inPayload = { bank_account_id: tId, company_id: finalCompId, tx_date: transferDate || todayISO, description: `${currentBank.bank_name} Hesabından Transfer Geldi`, tx_type: 'in', amount: amountIn, currency: targetBank.currency, exchange_rate: rate, is_transfer: true, transfer_id: trfId, status: 'completed' }
        const { data: inTxData, error: txErr2 } = await supabase.from('bank_transactions').insert([inPayload]).select().single()
        if (txErr2) throw txErr2
        
        await recalculateAbsoluteBankBalance(tId)
        targetEntityData = { target_id: tId, type: 'bank', transaction_data: inTxData }

      } else if (tType === 'cash') {
        const targetCash = cashes.find(c => c.id === tId); if (!targetCash) throw new Error('Hedef kasa bulunamadı')
        targetName = targetCash.name
        
        const inPayload = { cash_register_id: tId, company_id: finalCompId, tx_date: transferDate || todayISO, description: `${currentBank.bank_name} Hesabından Çekilen Nakit`, tx_type: 'in', amount: amountIn, currency: targetCash.currency, exchange_rate: rate, is_transfer: true, transfer_id: trfId }
        const { data: inTxData, error: txErr3 } = await supabase.from('cash_transactions').insert([inPayload]).select().single()
        if (txErr3) throw txErr3
        
        await recalculateAbsoluteCashBalance(tId)
        targetEntityData = { target_id: tId, type: 'cash', transaction_data: inTxData }

      } else if (tType === 'card') {
        if (!targetCard) throw new Error('Hedef kredi kartı bulunamadı')
        targetName = targetCard.name
        
        const inPayload = { 
          card_id: tId, 
          company_id: finalCompId, 
          tx_date: transferDate || todayISO, 
          description: `Banka Ekstre Ödemesi (${currentBank.bank_name} - ${currentBank.account_name}) [${trfId}]`, 
          tx_type: 'payment', 
          amount: amountIn
        }
        const { data: inTxData, error: txErr4 } = await supabase.from('card_transactions').insert([inPayload]).select().single()
        if (txErr4) throw txErr4
        
        await recalculateAbsoluteCardDebt(tId)
        targetEntityData = { target_id: tId, type: 'card', transaction_data: inTxData }
      }

      await logActivity('bank_transfer', 'INSERT', `Transfer: ${currentBank.bank_name} -> ${targetName}`, outTxData.id, amountOut, currentBank.currency, null, { source_tx: outTxData, target_tx: targetEntityData, rate }, finalCompId)

      setIsTransferModalOpen(false); setTransferAmount(''); setTransferRate('1'); setTransferTarget(''); setTransferTargetAmount(''); setTransferCompanyId('common'); setTransferDate(todayISO)
      fetchTransactions(selectedBankId); fetchBanks(); fetchCashes(); fetchCards()
      toast.success(isCardTransfer ? `${targetName} kredi kartı ekstresi başarıyla ödendi!` : `${targetName} hesabına başarıyla transfer yapıldı.`)
    } catch (err: any) { toast.error("Transfer Hatası: " + err.message) }
  }

  async function openEditTxModal(tx: BankTransaction) {
    setEditingTx(tx)
    setEditTxDate(tx.tx_date)
    setEditTxBankAccountId(tx.bank_account_id)
    setEditTxCompanyId(tx.company_id || 'common')
    setEditTxType(tx.tx_type)
    setEditTxDesc(tx.description)
    setEditTxAmount(tx.amount.toString())
    setEditTxStatus(tx.status || 'completed')
    setPairedTxInfo(null)
    setEditTargetAmount('')

    const isTrf = Boolean(tx.is_transfer && tx.transfer_id)
    setIsEditingTransfer(isTrf)

    if (isTrf && tx.transfer_id) {
      try {
        const { data: bTxs } = await supabase
          .from('bank_transactions')
          .select('*, bank:bank_accounts(bank_name, account_name, currency)')
          .eq('transfer_id', tx.transfer_id)
          .neq('id', tx.id)
          .limit(1)

        if (bTxs && bTxs.length > 0) {
          const pair = bTxs[0]
          const bName = pair.bank ? `${pair.bank.bank_name} - ${pair.bank.account_name}` : 'Diğer Banka Hesabı'
          setPairedTxInfo({
            type: 'bank',
            id: pair.id,
            targetId: pair.bank_account_id,
            name: bName,
            amount: pair.amount,
            currency: pair.currency
          })
          setEditTargetAmount(pair.amount.toString())
        } else {
          const { data: cTxs } = await supabase
            .from('cash_transactions')
            .select('*, cash:cash_registers(name, currency)')
            .eq('transfer_id', tx.transfer_id)
            .neq('id', tx.id)
            .limit(1)

          if (cTxs && cTxs.length > 0) {
            const pair = cTxs[0]
            const cName = pair.cash ? pair.cash.name : 'Nakit Kasa'
            setPairedTxInfo({
              type: 'cash',
              id: pair.id,
              targetId: pair.cash_register_id,
              name: cName,
              amount: pair.amount,
              currency: pair.currency
            })
            setEditTargetAmount(pair.amount.toString())
          } else {
            const { data: cardTxs } = await supabase
              .from('card_transactions')
              .select('*, card:credit_cards(name)')
              .ilike('description', `%[${tx.transfer_id}]%`)
              .limit(1)

            if (cardTxs && cardTxs.length > 0) {
              const pair = cardTxs[0]
              const cardName = pair.card ? pair.card.name : 'Kredi Kartı'
              setPairedTxInfo({
                type: 'card',
                id: pair.id,
                targetId: pair.card_id,
                name: cardName,
                amount: pair.amount,
                currency: 'TRY'
              })
              setEditTargetAmount(pair.amount.toString())
            }
          }
        }
      } catch (e) {
        console.error('Error fetching paired transfer tx:', e)
      }
    }

    setIsTxEditModalOpen(true)
  }

  const handleEditTxAmountChange = (val: string) => {
    setEditTxAmount(val)
    if (isEditingTransfer && pairedTxInfo) {
      if (pairedTxInfo.currency === editingTx?.currency) {
        setEditTargetAmount(val)
      } else {
        const num = parseFloat(val) || 0
        const oldAmount = editingTx?.amount || 1
        if (num > 0 && oldAmount > 0) {
          const ratio = num / oldAmount
          setEditTargetAmount((pairedTxInfo.amount * ratio).toFixed(2))
        }
      }
    }
  }

  async function handleSaveEditedTransaction(e: React.FormEvent) {
    e.preventDefault()
    if (!editingTx) return
    const newAmount = parseFloat(editTxAmount)
    if (isNaN(newAmount) || newAmount < 0) {
      toast.error('Geçerli bir tutar giriniz.')
      return
    }
    const finalCompId = editTxCompanyId === 'common' ? null : editTxCompanyId

    try {
      const affectedBanks = new Set<string>()
      const affectedCashes = new Set<string>()
      const affectedCards = new Set<string>()

      affectedBanks.add(editingTx.bank_account_id)
      if (editTxBankAccountId && editTxBankAccountId !== editingTx.bank_account_id) {
        affectedBanks.add(editTxBankAccountId)
      }

      if (isEditingTransfer && editingTx.transfer_id) {
        const payload: any = {
          tx_date: editTxDate,
          company_id: finalCompId,
          description: editTxDesc,
          amount: newAmount,
          status: editTxStatus
        }
        if (editTxBankAccountId) {
          payload.bank_account_id = editTxBankAccountId
        }

        const { error: updErr1 } = await supabase
          .from('bank_transactions')
          .update(payload)
          .eq('id', editingTx.id)
        if (updErr1) throw updErr1

        if (pairedTxInfo) {
          let pairedNewAmount = newAmount
          if (editTargetAmount) {
            const parsedTarget = parseFloat(editTargetAmount)
            if (!isNaN(parsedTarget) && parsedTarget > 0) {
              pairedNewAmount = parsedTarget
            }
          } else if (pairedTxInfo.currency !== editingTx.currency && editingTx.amount > 0) {
            const ratio = newAmount / editingTx.amount
            pairedNewAmount = Math.round(pairedTxInfo.amount * ratio * 100) / 100
          }

          const pairedPayload: any = {
            tx_date: editTxDate,
            company_id: finalCompId,
            amount: pairedNewAmount
          }

          if (pairedTxInfo.type === 'bank') {
            affectedBanks.add(pairedTxInfo.targetId)
            await supabase.from('bank_transactions').update(pairedPayload).eq('id', pairedTxInfo.id)
          } else if (pairedTxInfo.type === 'cash') {
            affectedCashes.add(pairedTxInfo.targetId)
            await supabase.from('cash_transactions').update(pairedPayload).eq('id', pairedTxInfo.id)
          } else if (pairedTxInfo.type === 'card') {
            affectedCards.add(pairedTxInfo.targetId)
            await supabase.from('card_transactions').update(pairedPayload).eq('id', pairedTxInfo.id)
          }
        }

        await logActivity(
          'bank_transfer',
          'UPDATE',
          `Transfer hareketi güncellendi (Ref: ${editingTx.transfer_id}): ${editTxDesc}`,
          editingTx.id,
          newAmount,
          editingTx.currency,
          editingTx,
          payload,
          finalCompId
        )

        toast.success('Transfer hareketi ve karşı hesap kaydı güncellendi.')
      } else {
        const payload: any = {
          tx_date: editTxDate,
          company_id: finalCompId,
          tx_type: editTxType,
          description: editTxDesc,
          amount: newAmount,
          status: editTxStatus
        }
        if (editTxBankAccountId) {
          payload.bank_account_id = editTxBankAccountId
        }

        const { error: updErr } = await supabase
          .from('bank_transactions')
          .update(payload)
          .eq('id', editingTx.id)
        if (updErr) throw updErr

        // Eğer bir POS kart provizyon hareketi tekrar 'pending' (Bekleyen Provizyon) durumuna çekildiyse,
        // varsa daha önce kesilmiş komisyon satırını (POS-Z-CARD-COMM-...) temizle ki yeniden tahsil edildiğinde mükerrer oluşmasın.
        if (editTxStatus === 'pending' && editingTx.transfer_id && editingTx.transfer_id.includes('-IN-')) {
          const linkedCommId = editingTx.transfer_id.replace('-IN-', '-COMM-')
          await supabase
            .from('bank_transactions')
            .delete()
            .eq('bank_account_id', editTxBankAccountId || editingTx.bank_account_id)
            .eq('transfer_id', linkedCommId)
        }

        await logActivity(
          'bank_tx',
          'UPDATE',
          `Banka hareketi güncellendi: ${editTxDesc}`,
          editingTx.id,
          newAmount,
          editingTx.currency,
          editingTx,
          payload,
          finalCompId
        )

        toast.success('Banka hareketi başarıyla güncellendi.')
      }

      for (const bId of Array.from(affectedBanks)) {
        await recalculateAbsoluteBankBalance(bId)
      }
      for (const cId of Array.from(affectedCashes)) {
        await recalculateAbsoluteCashBalance(cId)
      }
      for (const cardId of Array.from(affectedCards)) {
        await recalculateAbsoluteCardDebt(cardId)
      }

      setIsTxEditModalOpen(false)
      setEditingTx(null)
      if (selectedBankId) fetchTransactions(selectedBankId)
      fetchBanks()
      fetchCashes()
      fetchCards()
    } catch (err: any) {
      toast.error('Güncelleme sırasında hata: ' + err.message)
    }
  }

  async function handleDeleteTransaction(txId: string, amount: number, type: 'in' | 'out', isTransfer: boolean, transferId?: string, status?: string) {
    let isOrphan = false
    if (transferId) {
      if (transferId.startsWith('SUPP-')) {
        const suppTxId = transferId.replace('SUPP-', '')
        const { data: srcTx } = await supabase.from('supplier_transactions').select('id').eq('id', suppTxId).maybeSingle()
        if (srcTx) {
          toast.error('Bu işlem Tedarikçiler / Satıcılar modülünden otomatik yansımıştır. Lütfen işlemi ait olduğu modülden iptal edin.');
          return;
        } else {
          isOrphan = true;
        }
      } else if (transferId.startsWith('CUST-')) {
        const custTxId = transferId.replace('CUST-', '')
        const { data: srcTx } = await supabase.from('customer_transactions').select('id').eq('id', custTxId).maybeSingle()
        if (srcTx) {
          toast.error('Bu işlem Müşteriler modülünden otomatik yansımıştır. Lütfen işlemi ait olduğu modülden iptal edin.');
          return;
        } else {
          isOrphan = true;
        }
      } else if (transferId.startsWith('EXP-')) {
        const expTxId = transferId.replace('EXP-', '')
        const { data: srcTx } = await supabase.from('expense_transactions').select('id').eq('id', expTxId).maybeSingle()
        if (srcTx) {
          toast.error('Bu işlem Giderler modülünden otomatik yansıtılmıştır. Silme işlemini Giderler sayfasından yapmalısınız.');
          return;
        } else {
          isOrphan = true;
        }
      } else if (transferId.startsWith('POS-') && !transferId.includes('-COMM-')) {
        toast.error('Bu işlem Mağaza (POS) modülünden otomatik yansımıştır. Lütfen işlemi ait olduğu modülden iptal edin.');
        return;
      } else if (transferId.startsWith('LOAN-')) {
        toast.error('Bu işlem Banka Kredileri modülünden otomatik yansımıştır. Lütfen taksit planı üzerinden ödemeyi iptal ediniz.');
        return;
      } else if (transferId.startsWith('SUB-')) {
        const { data: srcTx } = await supabase.from('credit_subscriptions').select('id').eq('id', transferId.replace('SUB-', '')).maybeSingle()
        if (srcTx) {
          toast.error('Bu işlem Abonelik modülünden otomatik yansımıştır. Lütfen tahsilatı Abonelik ekranından yönetin.');
          return;
        }
        isOrphan = true;
      } else if (transferId.startsWith('SRV-')) {
        toast.error('Bu işlem Teknik Servis fişinden yansımıştır. Lütfen fişin tahsilat yöntemini Teknik Servis ekranından değiştirin.');
        return;
      } else if (transferId.startsWith('PARTNER-')) {
        toast.error('Bu işlem Çözüm Ortakları modülünden otomatik yansımıştır. Lütfen işlemi Çözüm Ortakları ekranından yönetin.');
        return;
      }
    }

    const messageAdd = status === 'pending' ? 'Bu henüz bekleyen bir provizyondur, banka bakiyenizi etkilememiştir.' : 'İşlem tutarı banka bakiyenize iade edilecektir.'

    if (isTransfer) {
      setConfirmDialog({
        isOpen: true,
        title: 'Transferi İptal Et',
        message: 'DİKKAT: Bu bir transfer işlemidir. Sildiğinizde paranın gittiği/geldiği KARŞI HESAPTAKİ İŞLEM DE OTOMATİK SİLİNECEK ve bakiyeler geri alınacaktır. Onaylıyor musunuz?',
        confirmText: 'Evet, İptal Et',
        cancelText: 'Vazgeç',
        isDanger: true,
        onConfirm: () => executeDeleteTransaction(txId, amount, type, isTransfer, transferId)
      })
    } else {
      setConfirmDialog({
        isOpen: true,
        title: isOrphan ? 'Yetim Hareketi Sil' : 'Hareketi Sil',
        message: isOrphan
          ? 'Bu hareketin bağlı olduğu kaynak kayıt (Cari/Gider) sistemde bulunamadı (yetim kayıt). Banka hesabından kaldırıp bakiyeyi güncellemek istediğinize emin misiniz?'
          : `Hareketi silmek istediğinize emin misiniz? ${messageAdd}`,
        confirmText: 'Evet, Sil',
        cancelText: 'Vazgeç',
        isDanger: true,
        onConfirm: () => executeDeleteTransaction(txId, amount, type, isTransfer, transferId)
      })
    }
  }

  async function executeDeleteTransaction(txId: string, amount: number, type: 'in' | 'out', isTransfer: boolean, transferId?: string) {
    setConfirmDialog(prev => ({ ...prev, isOpen: false }))
    
    try {
      const txToDelete = transactions.find(t => t.id === txId)
      let oldDataPayload: any = { deleted_tx: txToDelete, related_txs: [] }
      
      const affectedBanks = new Set<string>();
      const affectedCashes = new Set<string>();
      const affectedCards = new Set<string>();

      if (isTransfer && transferId) {
        const { data: bTxs } = await supabase.from('bank_transactions').select('*').eq('transfer_id', transferId)
        if (bTxs) {
          for (const bTx of bTxs) {
            affectedBanks.add(bTx.bank_account_id)
            await supabase.from('bank_transactions').delete().eq('id', bTx.id)
            oldDataPayload.related_txs.push({ type: 'bank', data: bTx })
          }
        }
        const { data: cTxs } = await supabase.from('cash_transactions').select('*').eq('transfer_id', transferId)
        if (cTxs) {
          for (const cTx of cTxs) {
            affectedCashes.add(cTx.cash_register_id)
            await supabase.from('cash_transactions').delete().eq('id', cTx.id)
            oldDataPayload.related_txs.push({ type: 'cash', data: cTx })
          }
        }
        const { data: cardTxs } = await supabase.from('card_transactions').select('*').ilike('description', `%[${transferId}]%`)
        if (cardTxs) {
          for (const cardTx of cardTxs) {
            affectedCards.add(cardTx.card_id)
            await supabase.from('card_transactions').delete().eq('id', cardTx.id)
            oldDataPayload.related_txs.push({ type: 'card', data: cardTx })
          }
        }
      } else {
        if (selectedBankId) affectedBanks.add(selectedBankId);
        await supabase.from('bank_transactions').delete().eq('id', txId)
      }

      for (const bId of Array.from(affectedBanks)) await recalculateAbsoluteBankBalance(bId)
      for (const cId of Array.from(affectedCashes)) await recalculateAbsoluteCashBalance(cId)
      for (const cardId of Array.from(affectedCards)) await recalculateAbsoluteCardDebt(cardId)

      await logActivity(
        isTransfer ? 'bank_transfer' : 'bank_tx', 
        'DELETE', 
        isTransfer ? `Transfer İptal Edildi (Ref: ${transferId})` : `Banka hareketi silindi: ${txToDelete?.description}`, 
        txId, 
        amount, 
        txToDelete?.currency || '', 
        oldDataPayload, 
        null, 
        txToDelete?.company_id
      )

      toast.success('İşlem silindi ve bakiyeler güncellendi.')
    } catch(err:any) { toast.error("Silme işleminde hata oluştu: " + err.message) }
    
    fetchTransactions(selectedBankId!); fetchBanks(); fetchCashes(); fetchCards()
  }

  function openCollectModal(tx: BankTransaction) {
    setCollectingTx(tx)
    setCommissionAmount('')
    
    // Güvenli tarih hesabı: Valör için tx_date'in bir sonraki gününü yerel saat dilimine göre ayarla
    try {
      const parts = tx.tx_date.split('-').map(Number)
      if (parts.length === 3) {
        const nextDay = new Date(parts[0], parts[1] - 1, parts[2] + 1)
        const y = nextDay.getFullYear()
        const m = String(nextDay.getMonth() + 1).padStart(2, '0')
        const d = String(nextDay.getDate()).padStart(2, '0')
        setCollectDate(`${y}-${m}-${d}`)
      } else {
        setCollectDate(todayISO)
      }
    } catch {
      setCollectDate(todayISO)
    }
    
    setIsCollectModalOpen(true)
  }

  async function handleCollectSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!collectingTx || !selectedBankId || isCollecting) return

    const commission = parseFloat(commissionAmount) || 0
    if (commission < 0 || commission >= collectingTx.amount) {
      toast.error('Geçersiz komisyon tutarı. Tutar 0 ile işlemin ana tutarı arasında olmalıdır.')
      return
    }

    setIsCollecting(true)
    try {
      const { error: updErr } = await supabase.from('bank_transactions')
        .update({ status: 'completed', tx_date: collectDate }) 
        .eq('id', collectingTx.id)
      
      if (updErr) throw updErr

      // --- SİHİRLİ BAĞLANTI (TRANSFER ID) VE MÜKERRER KOMİSYON KORUMASI ---
      // Eğer POS'tan gelen ID "POS-Z-CARD-IN-2026-09-14" ise komisyon "POS-Z-CARD-COMM-2026-09-14" olur.
      // İdempotent koruma: Aynı provizyona ait eski/mükerrer bir komisyon kaydı varsa önce temizle, sonra tek kayıt ekle.
      const commTransferId = collectingTx.transfer_id
        ? collectingTx.transfer_id.replace('-IN-', '-COMM-')
        : `POS-COMM-${collectingTx.id}`

      await supabase
        .from('bank_transactions')
        .delete()
        .eq('bank_account_id', selectedBankId)
        .eq('transfer_id', commTransferId)

      if (commission > 0) {
        const commPayload = {
          bank_account_id: selectedBankId,
          company_id: collectingTx.company_id,
          tx_date: collectDate, 
          description: `POS Komisyon Kesintisi (Ref: ${collectingTx.description})`,
          tx_type: 'out',
          amount: commission,
          currency: collectingTx.currency,
          exchange_rate: collectingTx.exchange_rate,
          is_transfer: false,
          status: 'completed',
          transfer_id: commTransferId 
        }
        const { error: commErr } = await supabase.from('bank_transactions').insert([commPayload])
        if (commErr) throw commErr
      }

      await recalculateAbsoluteBankBalance(selectedBankId)

      await logActivity('bank_tx', 'UPDATE', `POS Provizyonu Tahsil Edildi. Kesinti: ${commission}`, collectingTx.id, collectingTx.amount, collectingTx.currency, null, { new_status: 'completed', commission_deducted: commission, new_date: collectDate }, collectingTx.company_id)

      toast.success('Tahsilat işlemi banka ekstrenizle aynı güne işlendi!')
      setIsCollectModalOpen(false)
      setCollectingTx(null)
      fetchTransactions(selectedBankId); fetchBanks()

    } catch (err: any) {
      toast.error("Tahsilat sırasında bir hata oluştu: " + err.message)
    } finally {
      setIsCollecting(false)
    }
  }

  const companyMatchedBanks = useMemo(() => {
    return banks.filter(b => matchesCompany(b.company_id))
  }, [banks, matchesCompany])

  const filteredBanks = companyMatchedBanks.filter(b => b.bank_name.toLowerCase().includes(searchTerm.toLowerCase()) || b.account_name.toLowerCase().includes(searchTerm.toLowerCase()))
  const selectedBank = banks.find(b => b.id === selectedBankId)

  useEffect(() => {
    if (selectedBankId && !companyMatchedBanks.some(b => b.id === selectedBankId)) {
      if (companyMatchedBanks.length > 0) {
        setSelectedBankId(companyMatchedBanks[0].id)
      } else {
        setSelectedBankId(null)
      }
    } else if (!selectedBankId && companyMatchedBanks.length > 0) {
      setSelectedBankId(companyMatchedBanks[0].id)
    }
  }, [companyMatchedBanks, selectedBankId])

  let currentRunningBalance = selectedBank ? selectedBank.balance : 0
  const allTransactionsWithBalance = transactions.map((t) => {
    const rowBalance = currentRunningBalance; 
    if (t.status !== 'pending') {
      if (t.tx_type === 'in') currentRunningBalance -= t.amount; 
      else currentRunningBalance += t.amount; 
    }
    return { ...t, running_balance: rowBalance }
  })

  const displayTransactions = allTransactionsWithBalance.filter((t) => {
    if (txSearchTerm.trim()) {
      const q = txSearchTerm.trim().toLowerCase();
      const matchDesc = (t.description || '').toLowerCase().includes(q);
      const matchComp = (t.company?.name || '').toLowerCase().includes(q);
      const matchTransfer = (t.transfer_id || '').toLowerCase().includes(q);
      const matchAmount = String(t.amount).includes(q) || formatMoney(t.amount, t.currency).formatted.toLowerCase().includes(q);
      const matchDate = formatDateTR(t.tx_date).toLowerCase().includes(q) || t.tx_date.includes(q);
      if (!matchDesc && !matchComp && !matchTransfer && !matchAmount && !matchDate) return false;
    }

    if (txPeriodFilter === 'this_month') {
      const thisMonth = todayISO.substring(0, 7);
      if (!t.tx_date.startsWith(thisMonth)) return false;
    } else if (txPeriodFilter === 'last_month') {
      const d = new Date(todayISO);
      d.setDate(1);
      d.setMonth(d.getMonth() - 1);
      const lastMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (!t.tx_date.startsWith(lastMonth)) return false;
    } else if (txPeriodFilter === 'custom') {
      if (txStartDate && t.tx_date < txStartDate) return false;
      if (txEndDate && t.tx_date > txEndDate) return false;
    }
    return true;
  })

  const totalTry = companyMatchedBanks.filter(b => b.currency === 'TRY').reduce((acc, b) => acc + b.balance, 0)
  const totalUsd = companyMatchedBanks.filter(b => b.currency === 'USD').reduce((acc, b) => acc + b.balance, 0)
  const totalEur = companyMatchedBanks.filter(b => b.currency === 'EUR').reduce((acc, b) => acc + b.balance, 0)
  const totalAvailKmhTry = companyMatchedBanks
    .filter(b => b.currency === 'TRY' && Number(b.kmh_limit || 0) > 0)
    .reduce((acc, b) => {
      const lim = Number(b.kmh_limit || 0)
      const used = b.balance < 0 ? Math.abs(b.balance) : 0
      return acc + Math.max(0, lim - used)
    }, 0)

  return (
    <div className="flex flex-col h-[calc(100vh-32px)] relative">
      <Toaster position="bottom-right" containerStyle={{ zIndex: 99999999 }} toastOptions={{ style: { background: '#0f172a', color: '#fff', border: '1px solid #1e293b', fontSize: '12px' } }} />
      
      <div style={{ animation: 'fadeInDown 0.4s both' }} className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-[#0d1322] border border-slate-800/80 p-4 rounded-xl shadow-md shrink-0 mb-4 transition-colors">
        <div className="flex items-center gap-3 text-white">
          <div className="p-2 bg-indigo-500/10 text-indigo-400 rounded-lg"><Landmark size={24} /></div>
          <div><h2 className="font-bold text-lg leading-none">Banka Hesapları</h2><p className="text-[10px] text-slate-400 mt-1">Banka bakiyeleriniz, KMH (Ek Hesap) limitleriniz ve hesaplar arası virman işlemleri</p></div>
        </div>
        <div className="flex flex-wrap items-center gap-5 text-xs font-mono">
          {totalAvailKmhTry > 0 && (
            <div className="flex flex-col items-end pr-4 border-r border-slate-800">
              <span className="text-[9px] text-amber-400/90 font-sans tracking-wide font-semibold">KULLANILABİLİR KMH LİMİTİ</span>
              <div className="flex gap-3 mt-0.5 font-bold">
                <span className="text-amber-300">{formatMoney(totalAvailKmhTry, 'TRY').formatted}</span>
              </div>
            </div>
          )}
          <div className="flex flex-col items-end"><span className="text-[9px] text-slate-400 font-sans tracking-wide">BANKALARDAKİ TOPLAM VARLIK</span>
            <div className="flex gap-3 mt-0.5 font-bold">
              {totalTry !== 0 && <span className={totalTry < 0 ? 'text-rose-400' : 'text-emerald-400'}>{formatMoney(totalTry, 'TRY').formatted}</span>}
              {totalUsd !== 0 && <span className={totalUsd < 0 ? 'text-rose-400' : 'text-indigo-400'}>{formatMoney(totalUsd, 'USD').formatted}</span>}
              {totalEur !== 0 && <span className={totalEur < 0 ? 'text-rose-400' : 'text-blue-400'}>{formatMoney(totalEur, 'EUR').formatted}</span>}
              {totalTry === 0 && totalUsd === 0 && totalEur === 0 && <span className="text-slate-500">0,00₺</span>}
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-4 flex-1 min-h-0">
        
        <div style={{ animation: 'fadeInUp 0.4s both 0.1s' }} className="w-full lg:w-[350px] bg-[#0d1322] border border-slate-800/80 rounded-xl flex flex-col shrink-0 shadow-lg">
          <div className="p-3 border-b border-slate-800/80 bg-[#0a0f1d] rounded-t-xl flex flex-col gap-3 shrink-0">
            <div className="flex justify-between items-center">
              <span className="text-xs font-bold text-slate-300">Hesap Listesi ({filteredBanks.length})</span>
              <button onClick={openAddModal} className="bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded-md text-[10px] font-bold flex items-center gap-1 transition-all active:scale-95"><Plus size={14} /> Yeni Hesap</button>
            </div>
            <div className="relative">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
              <input type="text" placeholder="Banka veya hesap adı ara..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full bg-[#070b14] border border-slate-700 rounded-lg pl-8 pr-3 py-1.5 text-[11px] text-slate-200 focus:outline-none focus:border-indigo-500/50 transition-all" />
            </div>
          </div>
          <div className="overflow-y-auto flex-1 custom-scrollbar p-2 space-y-1.5">
            {filteredBanks.length === 0 ? (
               <div className="flex flex-col items-center justify-center p-8 border border-dashed border-slate-700/60 rounded-xl bg-slate-800/10 text-slate-500 m-2 shadow-inner">
                 <Landmark size={32} className="mb-3 opacity-70 text-indigo-400 animate-bounce" />
                 <p className="text-[11px] font-bold text-slate-400">Henüz bir banka hesabı eklenmemiş.</p>
                 <p className="text-[9px] mt-1 text-slate-500">Sağ üstten yeni bir hesap oluşturabilirsiniz.</p>
               </div>
            ) : filteredBanks.map((item, index) => {
              const isSelected = item.id === selectedBankId
              const cardColor = item.account_color || CARD_COLORS[0].value
              const isDragging = draggedBankId === item.id
              const isDragOver = dragOverBankId === item.id && draggedBankId !== item.id
              const canReorder = !searchTerm.trim()
              return (
                <div 
                  key={item.id} 
                  draggable={canReorder}
                  onDragStart={(e) => handleBankDragStart(e, item.id)}
                  onDragOver={(e) => handleBankDragOver(e, item.id)}
                  onDrop={(e) => handleBankDrop(e, item.id)}
                  onDragEnd={handleBankDragEnd}
                  onClick={() => setSelectedBankId(item.id)} 
                  style={{ animation: 'fadeInUp 0.3s both', animationDelay: `${0.15 + (index * 0.05)}s` }}
                  className={`relative flex items-center justify-between py-2.5 pl-2 pr-3 rounded-xl cursor-pointer transition-all duration-200 border bg-gradient-to-br hover:-translate-y-0.5 group shadow-md ${cardColor} ${
                    isDragOver
                      ? 'border-indigo-300 ring-2 ring-indigo-400 scale-[1.02]'
                      : isSelected 
                        ? 'border-indigo-400 ring-2 ring-indigo-500/80 shadow-indigo-950/60 scale-[1.01]' 
                        : 'border-slate-800/80 hover:border-slate-600/90'
                  } ${isDragging ? 'opacity-40 scale-[0.98]' : ''}`}
                >
                  {canReorder && (
                    <div
                      className="flex flex-col items-center justify-center mr-1.5 text-slate-400/60 group-hover:text-slate-200 transition-colors shrink-0 select-none"
                      onClick={(e) => e.stopPropagation()}
                      title="Sıralamayı değiştirmek için sürükleyin veya oklara tıklayın"
                    >
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={(e) => moveBankStep(item.id, 'up', e)}
                        className="opacity-0 group-hover:opacity-100 disabled:opacity-20 hover:text-indigo-300 p-0.5 transition-opacity"
                        title="Yukarı Taşı"
                      >
                        <ChevronUp size={11} />
                      </button>
                      <GripVertical size={13} className="cursor-grab active:cursor-grabbing my-0.5 text-slate-400/70 group-hover:text-slate-300" />
                      <button
                        type="button"
                        disabled={index === filteredBanks.length - 1}
                        onClick={(e) => moveBankStep(item.id, 'down', e)}
                        className="opacity-0 group-hover:opacity-100 disabled:opacity-20 hover:text-indigo-300 p-0.5 transition-opacity"
                        title="Aşağı Taşı"
                      >
                        <ChevronDown size={11} />
                      </button>
                    </div>
                  )}
                  <div className="flex-1 min-w-0 pr-2 flex flex-col gap-0.5">
                     <div className="flex items-center gap-1.5">
                       <h4 className="text-[11px] font-bold text-white truncate tracking-wide">{item.bank_name}</h4>
                       {item.is_investment && (
                         <span className="text-[8px] font-bold px-1.5 py-0.2 rounded bg-emerald-500/25 text-emerald-300 border border-emerald-400/30">
                           Vadeli
                         </span>
                       )}
                     </div>
                     <p className="text-[9px] text-slate-300/90 truncate font-medium">{item.account_name}</p>
                     <span className="text-[9px] text-slate-300/80 flex items-center gap-1 mt-1 bg-black/30 px-1.5 py-0.5 rounded w-fit border border-white/5">
                        {item.company ? (item.company.is_personal ? <Home size={10} className="text-slate-300"/> : <Building size={10} className="text-indigo-300"/>) : <Globe size={10} className="text-indigo-300"/>}
                        <span className="truncate max-w-[130px]">{item.company ? item.company.name : 'Ortak Havuz Hesap'}</span>
                     </span>
                  </div>
                  <div className="text-right shrink-0">
                    <div className={`text-[11px] font-mono font-bold ${item.balance < 0 ? 'text-rose-400' : 'text-emerald-400'}`}>{formatMoney(item.balance, item.currency).formatted}</div>
                    <div className="text-[8px] text-slate-400 uppercase tracking-wider mt-0.5 font-semibold">BAKİYE</div>
                    {Number(item.kmh_limit || 0) > 0 && (() => {
                      const kmhLim = Number(item.kmh_limit || 0)
                      const usedKmh = item.balance < 0 ? Math.abs(item.balance) : 0
                      const availKmh = Math.max(0, kmhLim - usedKmh)
                      return (
                        <div className="mt-1 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/25 text-[8px] font-mono text-amber-300" title={`Tanımlı KMH Limiti: ${formatMoney(kmhLim, item.currency).formatted}`}>
                          KMH: {formatMoney(availKmh, item.currency).formatted}
                        </div>
                      )
                    })()}
                  </div>
                </div>
              )
            })}</div>
        </div>

        <div style={{ animation: 'fadeInUp 0.4s both 0.2s' }} className="flex-1 bg-[#0d1322] border border-slate-800/80 rounded-xl flex flex-col min-w-0 shadow-lg relative overflow-hidden">
          {selectedBank ? (
            <>
              <div className={`p-4 border-b border-white/10 bg-gradient-to-r ${selectedBank.account_color || CARD_COLORS[0].value} rounded-t-xl shrink-0 flex flex-col md:flex-row justify-between gap-4 relative z-10 shadow-lg`}>
                <div className="flex-1 w-full">
                   <div className="flex items-center justify-between mb-2">
                     <h2 className="text-lg font-bold text-white flex items-center gap-2">
                       {selectedBank.bank_name} <span className="text-sm font-normal text-slate-200/80">- {selectedBank.account_name}</span>
                       {selectedBank.is_investment && (
                         <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/25 text-emerald-300 border border-emerald-400/40 flex items-center gap-1 shadow-sm">
                           <TrendingUp size={11} /> Vadeli Yatırım Hesabı
                         </span>
                       )}
                     </h2>
                     <div className="flex items-center gap-1 bg-black/50 p-1 rounded-lg border border-white/15 backdrop-blur-md shadow-sm">
                       <button onClick={() => setIsExportModalOpen(true)} className="text-emerald-400 hover:text-white hover:bg-emerald-600/30 px-2 py-1 rounded text-[11px] font-bold transition flex items-center gap-1 cursor-pointer" title="Hesap Ekstresi / Dışa Aktar (PDF ve Excel)"><FileSpreadsheet size={13} /><span>Ekstre / Çıktı</span></button>
                      <div className="w-px h-4 bg-white/15" />
                      <button onClick={(e) => openEditModal(selectedBank, e)} className="text-slate-300 hover:text-indigo-300 p-1 transition"><Edit3 size={14} /></button>
                       <button onClick={(e) => handleDeleteBank(selectedBank.id, e)} className="text-slate-300 hover:text-rose-400 p-1 transition"><Trash2 size={14} /></button>
                     </div>
                   </div>
                   <div className="flex flex-wrap items-center gap-2">
                     <div className="flex items-center gap-2 text-[11px] text-white bg-black/40 p-1.5 px-2.5 rounded-lg border border-white/10 backdrop-blur-md w-fit">
                       <Hash size={12} className="text-slate-400" /> <span className="font-mono tracking-widest">{selectedBank.iban || 'IBAN GİRİLMEMİŞ'}</span>
                     </div>
                     <span className="bg-black/40 text-slate-200 text-[10px] px-2.5 py-1.5 rounded-lg border border-white/10 backdrop-blur-md flex items-center gap-1">Hesap Sahibi: {selectedBank.company ? selectedBank.company.name : 'Ortak Bağımsız Hesap'}</span>
                   </div>
                </div>
                <div className="flex flex-wrap items-stretch gap-2.5 w-full md:w-auto">
                  {Number(selectedBank.kmh_limit || 0) > 0 && (() => {
                    const kmhLim = Number(selectedBank.kmh_limit || 0)
                    const usedKmh = selectedBank.balance < 0 ? Math.abs(selectedBank.balance) : 0
                    const availKmh = Math.max(0, kmhLim - usedKmh)
                    const totalAvail = Math.max(0, selectedBank.balance + kmhLim)
                    return (
                      <div className="flex flex-col justify-center items-end bg-black/40 px-4 py-2.5 rounded-xl border border-amber-500/30 min-w-[175px] flex-1 md:flex-initial relative overflow-hidden backdrop-blur-md shadow-inner">
                        <span className="text-[9px] font-bold text-amber-300/90 mb-0.5 tracking-wider uppercase">KULLANILABİLİR KMH LİMİTİ</span>
                        <span className="text-lg font-black font-mono text-amber-300">{formatMoney(availKmh, selectedBank.currency).formatted}</span>
                        <div className="flex items-center gap-2 mt-1 text-[9px] font-mono text-slate-300/90">
                          <span>Limit: {formatMoney(kmhLim, selectedBank.currency).formatted}</span>
                          <span>•</span>
                          <span className="text-cyan-300 font-bold" title="Bakiye + Kullanılabilir KMH">Top. Kullanılabilir: {formatMoney(totalAvail, selectedBank.currency).formatted}</span>
                        </div>
                      </div>
                    )
                  })()}
                  <div className="flex flex-col justify-center items-end bg-black/40 px-5 py-3 rounded-xl border border-white/10 min-w-[160px] flex-1 md:flex-initial relative overflow-hidden backdrop-blur-md shadow-inner group">
                    <span className="text-[10px] font-bold text-slate-300 mb-1 tracking-widest">GÜNCEL BAKİYE</span>
                    <span className={`text-2xl font-black font-mono ${selectedBank.balance < 0 ? 'text-rose-400' : 'text-emerald-400'}`}>{formatMoney(selectedBank.balance, selectedBank.currency).formatted}</span>
                  </div>
                </div>
              </div>

              <div className="p-4 flex-1 flex flex-col min-h-0 relative z-10 overflow-y-auto lg:overflow-hidden custom-scrollbar">
                <div style={{ animation: 'fadeInUp 0.4s both 0.3s' }} className="flex flex-wrap xl:flex-nowrap gap-4 mb-4 shrink-0">
                  <form onSubmit={handleAddTransaction} className="flex-1 flex flex-wrap items-end gap-2.5 bg-[#070b14] p-3 rounded-lg border border-slate-800">
                    <div className="w-28"><label className="block text-[9px] text-slate-400 mb-0.5">Tarih</label><input type="date" required value={txDate} onChange={(e) => setTxDate(e.target.value)} className="w-full bg-[#0d1322] border border-slate-700 rounded px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none transition-colors" /></div>
                    
                    <div className="w-32">
                       <label className="block text-[9px] text-slate-400 mb-0.5">İlgili Merkez *</label>
                       <select value={txCompanyId} onChange={(e) => setTxCompanyId(e.target.value)} required className="w-full bg-[#0d1322] border border-slate-700 rounded px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none transition-colors">
                         <option value="common">🌍 Ortak / Bağımsız İşlem</option>
                         <optgroup label="Ticari Şirketler">{companies.filter(c => !c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
                         <optgroup label="Şahsi Merkezler">{companies.filter(c => c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
                       </select>
                    </div>

                    <div className="w-28"><label className="block text-[9px] text-slate-400 mb-0.5">İşlem Yönü</label><select value={txType} onChange={(e) => setTxType(e.target.value as any)} className="w-full bg-[#0d1322] border border-slate-700 rounded px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none transition-colors"><option value="in">Giriş / Gelir (+)</option><option value="out">Çıkış / Gider (-)</option></select></div>
                    <div className="flex-1 min-w-[120px]"><label className="block text-[9px] text-slate-400 mb-0.5">Açıklama</label><input type="text" placeholder="Örn: Kira Ödemesi" value={txDesc} onChange={(e) => setTxDesc(e.target.value)} className="w-full bg-[#0d1322] border border-slate-700 rounded px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none transition-colors" /></div>
                    <div className="w-28"><label className="block text-[9px] text-slate-400 mb-0.5">Tutar ({selectedBank.currency})</label><input type="number" step="0.01" required placeholder="0.00" value={txAmount} onChange={(e) => setTxAmount(e.target.value)} className="w-full bg-[#0d1322] border border-slate-700 rounded px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none font-mono transition-colors" /></div>
                    <button type="submit" className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-1.5 rounded text-[11px] font-bold transition-all active:scale-95 h-[26px]">Ekle</button>
                  </form>
                  <div className="flex gap-2 shrink-0">
                    {selectedBank.is_investment && (
                      <button 
                        type="button"
                        onClick={openInterestModal} 
                        className="bg-emerald-600/20 hover:bg-emerald-600 border border-emerald-500/50 text-emerald-300 hover:text-white px-4 py-3 rounded-lg text-xs font-bold transition-all active:scale-95 flex flex-col items-center justify-center gap-1.5 min-w-[120px] shadow-sm shadow-emerald-950/40 cursor-pointer"
                        title="Hesapta duran bakiye için günlük faiz geliri ekle"
                      >
                        <TrendingUp size={18} />
                        <span>Günlük Faiz Ekle</span>
                      </button>
                    )}
                    <button type="button" onClick={() => setIsExportModalOpen(true)} className="bg-emerald-600/20 hover:bg-emerald-600 border border-emerald-500/50 text-emerald-300 hover:text-white px-3.5 py-3 rounded-lg text-xs font-bold transition-all active:scale-95 flex flex-col items-center justify-center gap-1.5 min-w-[110px] cursor-pointer" title="Hesap ekstresini PDF veya Excel olarak dışa aktar"><FileSpreadsheet size={18} /><span>Ekstre / Çıktı</span></button>
                    <button onClick={() => { setIsTransferModalOpen(true); setTransferDate(todayISO); setTransferTarget(''); setTransferAmount(''); setTransferRate('1'); setTargetCurrency('TRY'); setTransferTargetAmount(''); setTransferCompanyId('common') }} className="bg-indigo-600/20 hover:bg-indigo-600 border border-indigo-500/50 text-indigo-300 hover:text-white px-4 py-3 rounded-lg text-xs font-bold transition-all active:scale-95 flex flex-col items-center justify-center gap-1.5 min-w-[120px]"><ArrowRightLeft size={18} /> Virman / Transfer</button>
                  </div>
                </div>

                {/* BEKLEYEN PROVİZYON BİLGİLENDİRME & HIZLI İŞLEM BARI */}
                {displayTransactions.some(t => t.status === 'pending') && (
                  <div className="mb-3 p-3 bg-gradient-to-r from-amber-950/30 via-slate-900 to-[#0d1322] border border-amber-500/40 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md shrink-0">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="p-2 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 shrink-0">
                        <Clock size={16} />
                      </div>
                      <div>
                        <div className="text-xs font-bold text-amber-300 flex items-center gap-2">
                          <span>Bekleyen POS Provizyonu ({displayTransactions.filter(t => t.status === 'pending').length} Adet)</span>
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-200 font-mono font-bold">
                            Toplam {formatMoney(displayTransactions.filter(t => t.status === 'pending').reduce((sum, t) => sum + t.amount, 0), selectedBank.currency).formatted}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-400 mt-0.5">
                          Mağaza kredi kartı satışından gelen provizyonlar henüz banka bakiyesini etkilemez. Ertesi gün banka ekstrenize yansıdığında komisyon kesintisini girerek hesaba aktarabilirsiniz.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {displayTransactions.filter(t => t.status === 'pending').slice(0, 1).map((pTx) => (
                        <button
                          key={pTx.id}
                          type="button"
                          onClick={() => openCollectModal(pTx)}
                          className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] px-3 py-1.5 rounded-lg shadow-sm shadow-emerald-950/40 flex items-center gap-1.5 transition-all active:scale-95 whitespace-nowrap cursor-pointer"
                          title="Komisyon girerek hesaba geçir"
                        >
                          <CheckCircle size={13} />
                          <span>Komisyon Gir & Hesaba Geçir</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* HAREKETLER ARAMA & FİLTRELEME VE İSTATİSTİK BARI */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3 bg-[#070b14] p-2.5 rounded-lg border border-slate-800 shrink-0">
                  <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px]">
                    <div className="relative flex-1 min-w-[160px] max-w-xs">
                      <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
                      <input
                        type="text"
                        placeholder="Hareketlerde ara (açıklama, tutar, merkez)..."
                        value={txSearchTerm}
                        onChange={(e) => setTxSearchTerm(e.target.value)}
                        className="w-full bg-[#0d1322] border border-slate-700/80 rounded-md pl-8 pr-7 py-1 text-[11px] text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500/60 transition-all"
                      />
                      {txSearchTerm && (
                        <button
                          type="button"
                          onClick={() => setTxSearchTerm('')}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 text-xs"
                        >
                          ✕
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1 bg-[#0d1322] p-0.5 rounded-md border border-slate-800">
                      <button
                        type="button"
                        onClick={() => setTxPeriodFilter('all')}
                        className={`px-2.5 py-1 rounded text-[10px] font-medium transition-colors ${
                          txPeriodFilter === 'all'
                            ? 'bg-indigo-600 text-white font-bold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Tümü ({transactions.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTxPeriodFilter('this_month')}
                        className={`px-2.5 py-1 rounded text-[10px] font-medium transition-colors ${
                          txPeriodFilter === 'this_month'
                            ? 'bg-indigo-600 text-white font-bold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Bu Ay
                      </button>
                      <button
                        type="button"
                        onClick={() => setTxPeriodFilter('last_month')}
                        className={`px-2.5 py-1 rounded text-[10px] font-medium transition-colors ${
                          txPeriodFilter === 'last_month'
                            ? 'bg-indigo-600 text-white font-bold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Geçen Ay
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTxPeriodFilter('custom')
                          if (!txStartDate) setTxStartDate(`${todayISO.substring(0, 7)}-01`)
                          if (!txEndDate) setTxEndDate(todayISO)
                        }}
                        className={`px-2.5 py-1 rounded text-[10px] font-medium transition-colors ${
                          txPeriodFilter === 'custom'
                            ? 'bg-indigo-600 text-white font-bold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Özel Tarih
                      </button>
                    </div>

                    {txPeriodFilter === 'custom' && (
                      <div className="flex items-center gap-1.5 bg-[#0d1322] border border-indigo-500/40 px-2 py-0.5 rounded-md text-[11px] animate-in fade-in duration-150">
                        <CalendarIcon size={12} className="text-indigo-400 shrink-0" />
                        <input
                          type="date"
                          value={txStartDate}
                          onChange={(e) => setTxStartDate(e.target.value)}
                          className="bg-[#070b14] text-slate-200 px-1.5 py-0.5 rounded border border-slate-700 text-[10px] focus:outline-none focus:border-indigo-500 font-mono"
                          title="Başlangıç Tarihi"
                        />
                        <span className="text-slate-500 text-[10px]">-</span>
                        <input
                          type="date"
                          value={txEndDate}
                          onChange={(e) => setTxEndDate(e.target.value)}
                          className="bg-[#070b14] text-slate-200 px-1.5 py-0.5 rounded border border-slate-700 text-[10px] focus:outline-none focus:border-indigo-500 font-mono"
                          title="Bitiş Tarihi"
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-[10px] font-mono shrink-0">
                    <span className="text-slate-400">
                      Görüntülenen: <strong className="text-indigo-400 font-bold">{displayTransactions.length}</strong> / {transactions.length}
                    </span>
                    <div className="h-3 w-px bg-slate-800" />
                    <span className="text-emerald-400 font-bold" title="Görüntülenen Giriş Toplamı">
                      + {formatMoney(displayTransactions.filter(t => t.tx_type === 'in' && t.status !== 'pending').reduce((s, t) => s + t.amount, 0), selectedBank.currency).formatted}
                    </span>
                    <span className="text-rose-400 font-bold" title="Görüntülenen Çıkış Toplamı">
                      - {formatMoney(displayTransactions.filter(t => t.tx_type === 'out' && t.status !== 'pending').reduce((s, t) => s + t.amount, 0), selectedBank.currency).formatted}
                    </span>
                  </div>
                </div>

                <div className="border border-slate-800/80 rounded-lg overflow-auto custom-scrollbar flex-1 min-h-0">
                  <table className="w-full text-left text-[11px] relative">
                    <thead className="sticky top-0 bg-[#0a0f1d] z-10 border-b border-slate-800 shadow-sm">
                      <tr className="border-b border-slate-800/80 text-slate-400">
                        <th className="p-2.5 font-medium bg-[#0a0f1d]">Tarih</th>
                        <th className="p-2.5 font-medium bg-[#0a0f1d]">Açıklama & Merkez</th>
                        <th className="p-2.5 font-medium text-right text-emerald-400 bg-[#0a0f1d]">Giriş (+)</th>
                        <th className="p-2.5 font-medium text-right text-rose-400 bg-[#0a0f1d]">Çıkış (-)</th>
                        <th className="p-2.5 font-medium text-right text-slate-300 bg-[#0e1629]">Bakiye</th>
                        <th className="p-2.5 font-medium text-center w-[130px] bg-[#0a0f1d]">İşlem</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/50">
                      {displayTransactions.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="p-6 text-center">
                            <div className="flex flex-col items-center justify-center p-8 border border-dashed border-slate-700/60 rounded-xl bg-slate-800/10 text-slate-500 shadow-inner my-2 mx-2">
                               <RefreshCw size={32} className="mb-3 opacity-70 text-indigo-400 animate-bounce" />
                               <p className="text-[11px] font-bold text-slate-400">
                                 {transactions.length === 0 ? 'Bu hesaba ait henüz hareket bulunmuyor.' : 'Arama veya filtre kriterinize uygun hareket bulunamadı.'}
                               </p>
                               {(txSearchTerm || txPeriodFilter !== 'all') && (
                                 <button
                                   type="button"
                                   onClick={() => { setTxSearchTerm(''); setTxPeriodFilter('all'); setTxStartDate(''); setTxEndDate(''); }}
                                   className="mt-3 text-[10px] text-indigo-400 hover:text-indigo-300 underline font-medium cursor-pointer"
                                 >
                                   Filtreleri Temizle
                                 </button>
                               )}
                            </div>
                          </td>
                        </tr>
                      ) : displayTransactions.map((t, index) => (
                          <tr 
                            key={t.id} 
                            style={{ animation: 'fadeSlideRight 0.3s both', animationDelay: `${Math.min(0.05 + (index * 0.015), 0.35)}s` }}
                            className={`hover:bg-slate-800/30 font-mono transition-colors ${t.status === 'pending' ? 'bg-amber-900/10' : ''}`}
                          >
                            <td className="p-2.5 text-slate-400 align-top">{formatDateTR(t.tx_date)}</td>
                            <td className="p-2.5 text-slate-200 font-sans align-top">
                               <div className="flex items-center gap-2 mb-1">
                                 {t.transfer_id?.startsWith('POS') ? <span className="text-[9px] bg-purple-500/20 text-purple-400 px-1.5 py-0.5 rounded border border-purple-500/30 flex items-center gap-1">Mağaza</span> 
                                 : t.transfer_id?.startsWith('SUPP') ? <span className="text-[9px] bg-amber-500/20 text-amber-400 px-1.5 py-0.5 rounded border border-amber-500/30 flex items-center gap-1">Tedarikçi Ödemesi</span> 
                                 : t.transfer_id?.startsWith('CUST') ? <span className="text-[9px] bg-blue-500/20 text-blue-400 px-1.5 py-0.5 rounded border border-blue-500/30 flex items-center gap-1">Müşteri Tahsilatı</span> 
                                 : t.transfer_id?.startsWith('EXP') ? <span className="text-[9px] bg-rose-500/20 text-rose-400 px-1.5 py-0.5 rounded border border-rose-500/30 flex items-center gap-1">Gider Ödemesi</span> 
                                 : t.transfer_id?.startsWith('SRV-') ? <span className="text-[9px] bg-sky-500/20 text-sky-300 px-1.5 py-0.5 rounded border border-sky-500/30 flex items-center gap-1">Servis Havalesi</span>
                                 : t.transfer_id?.startsWith('PARTNER-PAY') ? <span className="text-[9px] bg-teal-500/20 text-teal-300 px-1.5 py-0.5 rounded border border-teal-500/30 flex items-center gap-1">🤝 Çözüm Ortağı Ödemesi</span> 
                                 : t.transfer_id?.startsWith('PARTNER-INC') ? <span className="text-[9px] bg-indigo-500/20 text-indigo-300 px-1.5 py-0.5 rounded border border-indigo-500/30 flex items-center gap-1">🤝 Ortak İşi Tahsilatı</span> 
                                 : t.description?.toLowerCase().includes('kredi kartı') ? <span className="text-[9px] bg-purple-500/20 text-purple-400 px-1.5 py-0.5 rounded border border-purple-500/30 flex items-center gap-1"><CreditCard size={10}/> Kredi Kartı Ödemesi</span>
                                 : t.is_transfer ? <span className="text-[9px] bg-indigo-500/20 text-indigo-400 px-1.5 py-0.5 rounded border border-indigo-500/30 flex items-center gap-1"><ArrowRightLeft size={10}/> Kasa/Banka Transferi</span> 
                                 : (t.transfer_id?.startsWith('LOAN') || t.description?.toLowerCase().includes('kredi taksiti')) ? (
                                     t.transfer_id?.startsWith('LOAN-DISBURSE') 
                                       ? <span className="text-[9px] bg-sky-500/20 text-sky-400 px-1.5 py-0.5 rounded border border-sky-500/30 flex items-center gap-1"><Landmark size={10}/> Kredi Kullandırımı</span>
                                       : <span className="text-[9px] bg-indigo-500/20 text-indigo-300 px-1.5 py-0.5 rounded border border-indigo-500/30 flex items-center gap-1"><Landmark size={10}/> Kredi Taksiti</span>
                                   )
                                 : (t.tx_type === 'in' && t.description?.toLowerCase().includes('faiz')) ? <span className="text-[9px] bg-emerald-500/20 text-emerald-400 px-1.5 py-0.5 rounded border border-emerald-500/30 flex items-center gap-1"><TrendingUp size={10}/> Faiz Geliri</span>
                                 : (t.tx_type === 'out' && t.description?.toLowerCase().includes('faiz')) ? <span className="text-[9px] bg-amber-500/20 text-amber-400 px-1.5 py-0.5 rounded border border-amber-500/30 flex items-center gap-1"><TrendingDown size={10}/> Faiz / KMH Gideri</span>
                                 : ''} 
                                 
                                 {t.status === 'pending' && (
                                    <button
                                      type="button"
                                      onClick={() => openCollectModal(t)}
                                      className="text-[9px] bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 px-1.5 py-0.5 rounded border border-amber-500/40 flex items-center gap-1 animate-pulse transition cursor-pointer"
                                      title="Komisyon girerek hesaba geçirmek için tıklayın"
                                    >
                                      <Clock size={10} />
                                      <span>⏱ Bekleyen Provizyon</span>
                                    </button>
                                 )}
                                 
                                 {t.description}
                               </div>
                               <div className="flex items-center gap-1 text-[9px] text-slate-500">
                                  {t.company ? (t.company.is_personal ? <Home size={10} className="text-slate-400"/> : <Building size={10} className="text-indigo-400"/>) : <Globe size={10} className="text-indigo-500/70"/>}
                                  {t.company ? t.company.name : 'Ortak / Bağımsız İşlem'}
                               </div>
                            </td>
                            <td className="p-2.5 text-right text-emerald-400 font-medium align-top">
                               {t.tx_type === 'in' ? formatMoney(t.amount, t.currency).formatted : '-'}
                            </td>
                            <td className="p-2.5 text-right text-rose-400 font-medium align-top">
                               {t.tx_type === 'out' ? formatMoney(t.amount, t.currency).formatted : '-'}
                            </td>
                            <td className={`p-2.5 text-right font-medium align-top bg-slate-800/10 ${t.status === 'pending' ? 'text-slate-500 italic' : 'text-slate-300'}`}>
                               {t.status === 'pending' ? 'Bakiye Etkilenmedi' : formatMoney(t.running_balance, t.currency).formatted}
                            </td>
                            <td className="p-2.5 text-center align-top">
                              <div className="flex items-center justify-center gap-1.5">
                                {t.status === 'pending' && (
                                  <button 
                                    type="button"
                                    onClick={() => openCollectModal(t)} 
                                    className="flex items-center gap-1 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px] px-2 py-1 rounded shadow-sm shadow-emerald-950/40 transition-all active:scale-95 whitespace-nowrap cursor-pointer" 
                                    title="Banka komisyonunu manuel girerek hesaba geçir"
                                  >
                                    <CheckCircle size={12} />
                                    <span>Hesaba Geçir</span>
                                  </button>
                                )}
                                <button 
                                  type="button"
                                  onClick={() => openEditTxModal(t)} 
                                  className="text-slate-500 hover:text-indigo-400 p-1.5 hover:bg-slate-800 rounded transition cursor-pointer" 
                                  title="Hareketi Düzenle"
                                >
                                  <Edit3 size={13} />
                                </button>
                                <button 
                                  type="button"
                                  onClick={() => handleDeleteTransaction(t.id, t.amount, t.tx_type, t.is_transfer, t.transfer_id, t.status)} 
                                  className="text-slate-500 hover:text-rose-400 p-1.5 hover:bg-slate-800 rounded transition cursor-pointer" 
                                  title="Sil"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </td>
                          </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (<div className="flex-1 flex flex-col items-center justify-center p-8 m-4 border border-dashed border-slate-700/60 rounded-xl bg-slate-800/10 text-slate-500 shadow-inner z-0"><Landmark size={48} className="mb-4 opacity-70 text-indigo-400 animate-bounce" /><p className="text-sm font-bold text-slate-400">Lütfen soldan bir banka hesabı seçin</p></div>)}
        </div>
      </div>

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

      {isCollectModalOpen && collectingTx && selectedBank && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200" style={{ zIndex: 99999 }}>
          <div className="bg-[#0f172a] border border-emerald-900/50 rounded-xl w-full max-w-sm shadow-2xl animate-in zoom-in-95 duration-200 overflow-hidden">
            <div className="p-4 bg-emerald-900/20 border-b border-emerald-900/30 flex justify-between items-center">
              <h3 className="text-sm font-bold text-emerald-400 flex items-center gap-2">
                <CheckCircle size={18} /> Bekleyen POS Tahsilatı
              </h3>
              <button onClick={() => setIsCollectModalOpen(false)} className="text-slate-400 hover:text-white transition">
                <X size={18} />
              </button>
            </div>
            
            <form onSubmit={handleCollectSubmit} className="p-5 space-y-4">
              <div className="bg-[#070b14] border border-slate-800 p-3 rounded-lg text-center flex flex-col items-center justify-center">
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider mb-1">Bekleyen Tutar</span>
                <span className="text-xl font-bold font-mono text-white">{formatMoney(collectingTx.amount, collectingTx.currency).formatted}</span>
              </div>

              <div>
                <label className="flex items-center gap-2 text-xs font-bold text-slate-300 mb-1.5">
                  <CalendarIcon size={14} className="text-blue-400" /> Ekstreye Yansıma Tarihi (Valör)
                </label>
                <input 
                  type="date" 
                  required
                  value={collectDate} 
                  onChange={(e) => setCollectDate(e.target.value)} 
                  className="w-full bg-[#070b14] border border-slate-700 rounded-lg px-3 py-2 text-slate-200 focus:outline-none focus:border-blue-500 text-sm transition-colors" 
                  style={{ colorScheme: 'dark' }}
                />
                <p className="text-[9px] text-slate-500 mt-1.5">Paranın banka hesabınıza fiilen geçtiği tarih.</p>
              </div>

              <div>
                <label className="flex items-center gap-2 text-xs font-bold text-slate-300 mb-1.5">
                  <Percent size={14} className="text-rose-400" /> Banka POS Komisyon Kesintisi
                </label>
                <input 
                  type="number" 
                  step="0.01" 
                  placeholder="Ekstreden bakarak girin (Örn: 35.50)" 
                  value={commissionAmount} 
                  onChange={(e) => setCommissionAmount(e.target.value)} 
                  className="w-full bg-[#070b14] border border-rose-900/50 rounded-lg px-3 py-2.5 text-rose-400 focus:outline-none focus:border-rose-500 font-mono text-sm transition-colors placeholder:text-slate-600" 
                />
                <p className="text-[9px] text-slate-500 mt-1.5">Eğer komisyon kesilmediyse boş bırakabilirsiniz. Girdiğiniz tutar banka hesabınızdan "Gider (-)" olarak otomatik düşülecektir.</p>
              </div>

              <div className="pt-2 border-t border-slate-800/80">
                <div className="flex justify-between items-end mb-4">
                  <span className="text-xs font-bold text-emerald-400">Hesaba Geçecek Net Tutar:</span>
                  <span className="text-lg font-bold font-mono text-emerald-400">
                    {formatMoney(collectingTx.amount - (parseFloat(commissionAmount) || 0), collectingTx.currency).formatted}
                  </span>
                </div>
                
                <button
                  type="submit"
                  disabled={isCollecting}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-2.5 rounded-lg transition-all active:scale-95 shadow-lg shadow-emerald-900/20 flex items-center justify-center gap-2"
                >
                  <CheckCircle size={16} /> {isCollecting ? 'İşleniyor...' : 'Tahsilatı Onayla ve İşle'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- TRANSFER MODALI --- */}
      {isTransferModalOpen && selectedBank && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200" style={{ zIndex: 99999 }}>
          <div className="bg-[#0f172a] border border-slate-800 rounded-xl w-full max-w-md p-5 shadow-2xl animate-in zoom-in-95 duration-200">
            <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2"><ArrowRightLeft size={16} className="text-indigo-500" /> Hesaplar Arası Transfer (Virman)</h3>
            <form onSubmit={handleSaveTransfer} className="space-y-4 text-[11px]">
              <div className="bg-[#070b14] p-3 rounded-lg border border-slate-800/80">
                <div className="flex items-center justify-between mb-1">
                  <span className="block text-[9px] text-slate-500 uppercase font-bold">Çıkış Yapılacak Kaynak Hesap</span>
                  <span className="text-[10px] text-slate-400">Mevcut Bakiye</span>
                </div>
                <div className="flex items-center justify-between text-slate-300 font-medium">
                  <span className="font-bold text-white text-xs">{selectedBank.bank_name} - {selectedBank.account_name}</span>
                  <span className={`font-mono font-bold text-sm ${selectedBank.balance > 0 ? 'text-emerald-400' : selectedBank.balance < 0 ? 'text-rose-400' : 'text-slate-400'}`}>
                    {formatMoney(selectedBank.balance, selectedBank.currency).formatted}
                  </span>
                </div>
              </div>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Transfer Tarihi *</label>
                  <input
                    type="date"
                    required
                    value={transferDate}
                    onChange={(e) => setTransferDate(e.target.value)}
                    className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors"
                    style={{ colorScheme: 'dark' }}
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Bu Transfer Hangi Merkeze Ait? *</label>
                  <select value={transferCompanyId} onChange={(e) => setTransferCompanyId(e.target.value)} required className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors">
                     <option value="common">🌍 Ortak / Bağımsız İşlem</option>
                     <optgroup label="Ticari Şirketler">{companies.filter(c => !c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
                     <optgroup label="Şahsi Merkezler">{companies.filter(c => c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Hedef Hesap (Paranın Gideceği Yer) *</label>
                <select value={transferTarget} onChange={(e) => handleTransferTargetSelect(e.target.value)} required className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors">
                  <option value="">Seçiniz</option>
                  {banks.filter(b => b.id !== selectedBank.id).length > 0 && (
                    <optgroup label="🏦 Diğer Banka Hesapları">
                      {banks.filter(b => b.id !== selectedBank.id).map(b => {
                        const comp = companies.find(cp => cp.id === b.company_id)
                        return (
                          <option key={`bank|${b.id}`} value={`bank|${b.id}`}>
                            🏦 {b.bank_name} - {b.account_name} {comp ? `(${comp.name})` : '(Ortak)'} — Bakiye: {formatMoney(b.balance, b.currency).formatted}
                          </option>
                        )
                      })}
                    </optgroup>
                  )}
                  {cashes.length > 0 && (
                    <optgroup label="💵 Nakit Kasalar">
                      {cashes.map(c => {
                        const comp = companies.find(cp => cp.id === c.company_id)
                        return (
                          <option key={`cash|${c.id}`} value={`cash|${c.id}`}>
                            💵 {c.name} {comp ? `(${comp.name})` : '(Ortak)'} — Bakiye: {formatMoney(c.balance, c.currency).formatted}
                          </option>
                        )
                      })}
                    </optgroup>
                  )}
                  {cards.length > 0 && (
                    <optgroup label="💳 Kredi Kartları (Ekstre Borç Ödemesi)">
                      {cards.map(c => {
                        const comp = companies.find(cp => cp.id === c.company_id)
                        return (
                          <option key={`card|${c.id}`} value={`card|${c.id}`}>
                            💳 {c.name} {comp ? `(${comp.name})` : '(Ortak)'} — Borç: {formatMoney(c.current_debt, 'TRY').formatted}
                          </option>
                        )
                      })}
                    </optgroup>
                  )}
                </select>
                {transferTarget && (() => {
                  const [tType, tId] = transferTarget.split('|')
                  if (tType === 'card') {
                    const targetCard = cards.find(a => a.id === tId)
                    if (!targetCard) return null
                    return (
                      <div className="mt-1 text-[10px] text-slate-400 flex items-center justify-between bg-purple-950/30 px-2.5 py-1.5 rounded border border-purple-500/30">
                        <span className="text-purple-300 flex items-center gap-1"><CreditCard size={12}/> Kredi Kartı Güncel Borcu:</span>
                        <span className="font-mono font-bold text-rose-400">{formatMoney(targetCard.current_debt, 'TRY').formatted}</span>
                      </div>
                    )
                  }
                  const targetAcc = (tType === 'bank' ? banks : cashes).find(a => a.id === tId)
                  if (!targetAcc) return null
                  return (
                    <div className="mt-1 text-[10px] text-slate-400 flex items-center justify-between bg-slate-900/50 px-2.5 py-1 rounded border border-slate-800">
                      <span className="text-slate-400">Hedef Hesap Güncel Bakiyesi:</span>
                      <span className="font-mono font-bold text-slate-200">{formatMoney(targetAcc.balance, targetAcc.currency).formatted}</span>
                    </div>
                  )
                })()}
              </div>

              <div className="flex gap-3 items-end">
                <div className="flex-1">
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-slate-400">
                      Çıkış Tutarı ({selectedBank.currency}) *
                    </label>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] text-slate-400">
                        Bakiye: <span className="font-mono font-bold text-emerald-400">{formatMoney(selectedBank.balance, selectedBank.currency).formatted}</span>
                      </span>
                    </div>
                  </div>
                  <div className="relative">
                    <input 
                      type="number" 
                      step="0.01" 
                      required 
                      placeholder="0.00" 
                      value={transferAmount} 
                      onChange={(e) => handleTransferAmountChange(e.target.value)} 
                      className={`w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-indigo-500 font-mono text-lg transition-colors ${selectedBank.balance > 0 || transferTarget?.startsWith('card|') ? 'pr-28' : ''}`} 
                    />
                    {transferTarget?.startsWith('card|') ? (() => {
                      const tCard = cards.find(c => c.id === transferTarget.split('|')[1])
                      if (tCard && tCard.current_debt > 0) {
                        return (
                          <button
                            type="button"
                            onClick={() => handleTransferAmountChange(tCard.current_debt.toString())}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold bg-purple-600/30 hover:bg-purple-600 text-purple-300 hover:text-white px-2 py-1 rounded border border-purple-500/40 transition-all active:scale-95 flex items-center gap-1"
                            title={`Tüm kart borcunu (${formatMoney(tCard.current_debt, 'TRY').formatted}) aktar`}
                          >
                            BORCU KAPAT
                          </button>
                        )
                      } else if (selectedBank.balance > 0) {
                        return (
                          <button
                            type="button"
                            onClick={() => handleTransferAmountChange(selectedBank.balance.toString())}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold bg-indigo-600/30 hover:bg-indigo-600 text-indigo-300 hover:text-white px-2 py-1 rounded border border-indigo-500/40 transition-all active:scale-95 flex items-center gap-1"
                            title={`Tüm bakiyeyi (${formatMoney(selectedBank.balance, selectedBank.currency).formatted}) aktar`}
                          >
                            TÜMÜ
                          </button>
                        )
                      }
                      return null
                    })() : selectedBank.balance > 0 && (
                      <button
                        type="button"
                        onClick={() => handleTransferAmountChange(selectedBank.balance.toString())}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold bg-indigo-600/30 hover:bg-indigo-600 text-indigo-300 hover:text-white px-2 py-1 rounded border border-indigo-500/40 transition-all active:scale-95 flex items-center gap-1"
                        title={`Tüm bakiyeyi (${formatMoney(selectedBank.balance, selectedBank.currency).formatted}) aktar`}
                      >
                        TÜMÜ
                      </button>
                    )}
                  </div>
                </div>
                {transferTarget && selectedBank.currency !== targetCurrency && (
                  <>
                    <div className="w-24">
                      <label className="block text-slate-400 mb-1">Döviz Kuru</label>
                      <input type="number" step="0.0001" required value={transferRate} onChange={(e) => handleTransferRateChange(e.target.value)} className="w-full bg-indigo-900/20 border border-indigo-500/50 rounded px-2 py-2 text-indigo-300 focus:outline-none font-mono text-lg text-center transition-colors" />
                    </div>
                    <div className="flex-1">
                      <label className="block text-emerald-400/80 mb-1">Giriş Tutarı ({targetCurrency}) *</label>
                      <input type="number" step="0.01" required placeholder="0.00" value={transferTargetAmount} onChange={(e) => handleTransferTargetAmountChange(e.target.value)} className="w-full bg-emerald-900/10 border border-emerald-500/30 rounded px-3 py-2 text-emerald-400 focus:outline-none font-mono text-lg transition-colors" />
                    </div>
                  </>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-4 border-t border-slate-800"><button type="button" onClick={() => setIsTransferModalOpen(false)} className="px-4 py-1.5 rounded text-slate-400 hover:bg-slate-800 transition-colors">İptal</button><button type="submit" className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-1.5 rounded font-medium transition-all active:scale-95 shadow-lg shadow-indigo-900/20 flex items-center gap-1.5"><ArrowRightLeft size={14}/> Transferi Gerçekleştir</button></div>
            </form>
          </div>
        </div>
      )}

      {/* --- BANKA HAREKETİ DÜZENLEME MODALI --- */}
      {isTxEditModalOpen && editingTx && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200" style={{ zIndex: 99999 }}>
          <div className="bg-[#0f172a] border border-slate-800 rounded-xl w-full max-w-md p-5 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Edit3 size={16} className="text-indigo-400" /> Banka Hareketini Düzenle
              </h3>
              <button 
                type="button" 
                onClick={() => { setIsTxEditModalOpen(false); setEditingTx(null) }} 
                className="text-slate-400 hover:text-white transition"
              >
                <X size={18} />
              </button>
            </div>

            {/* Bilgilendirme Bannerları */}
            {isEditingTransfer ? (
              <div className="mb-3 p-2.5 bg-indigo-950/40 border border-indigo-500/30 rounded-lg flex items-center gap-2 text-indigo-300 text-[11px]">
                <ArrowRightLeft size={16} className="shrink-0 text-indigo-400" />
                <span>
                  Bu bir <strong>Virman / Transfer</strong> işlemidir. Tarih ve tutar güncellemeleri karşı hesaba{pairedTxInfo?.name ? ` (${pairedTxInfo.name})` : ''} da otomatik yansıyacaktır.
                </span>
              </div>
            ) : editingTx.transfer_id && (editingTx.transfer_id.startsWith('POS') || editingTx.transfer_id.startsWith('SUPP') || editingTx.transfer_id.startsWith('CUST') || editingTx.transfer_id.startsWith('EXP') || editingTx.transfer_id.startsWith('LOAN')) ? (
              <div className="mb-3 p-2.5 bg-amber-950/30 border border-amber-500/30 rounded-lg flex items-center gap-2 text-amber-300 text-[11px]">
                <AlertTriangle size={16} className="shrink-0 text-amber-400" />
                <span>
                  Bu hareket harici bir modülden (Mağaza, Cari veya Gider) yansımıştır. Yapacağınız değişiklik doğrudan bu banka ekstre kaydını ve banka bakiyesini güncelleyecektir.
                </span>
              </div>
            ) : null}

            <form onSubmit={handleSaveEditedTransaction} className="space-y-3.5 text-[11px]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1 font-bold">İşlem Tarihi *</label>
                  <input
                    type="date"
                    required
                    value={editTxDate}
                    onChange={(e) => setEditTxDate(e.target.value)}
                    className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors"
                    style={{ colorScheme: 'dark' }}
                  />
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-bold">İlgili Merkez *</label>
                  <select
                    value={editTxCompanyId}
                    onChange={(e) => setEditTxCompanyId(e.target.value)}
                    required
                    className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors"
                  >
                    <option value="common">🌍 Ortak / Bağımsız İşlem</option>
                    <optgroup label="Ticari Şirketler">{companies.filter(c => !c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
                    <optgroup label="Şahsi Merkezler">{companies.filter(c => c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1 font-bold">Banka Hesabı</label>
                  <select
                    disabled={isEditingTransfer}
                    value={editTxBankAccountId}
                    onChange={(e) => setEditTxBankAccountId(e.target.value)}
                    className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-indigo-500 disabled:opacity-50 transition-colors"
                  >
                    {banks.map(b => (
                      <option key={b.id} value={b.id}>
                        {b.bank_name} - {b.account_name} ({b.currency})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-bold">İşlem Yönü</label>
                  <select
                    disabled={isEditingTransfer}
                    value={editTxType}
                    onChange={(e) => setEditTxType(e.target.value as any)}
                    className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-indigo-500 disabled:opacity-50 transition-colors"
                  >
                    <option value="in">Giriş / Gelir (+)</option>
                    <option value="out">Çıkış / Gider (-)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-bold">Açıklama *</label>
                <input
                  type="text"
                  required
                  value={editTxDesc}
                  onChange={(e) => setEditTxDesc(e.target.value)}
                  className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors"
                  placeholder="İşlem açıklaması"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1 font-bold">
                    Tutar ({editingTx.currency}) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={editTxAmount}
                    onChange={(e) => handleEditTxAmountChange(e.target.value)}
                    className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white font-mono text-base focus:outline-none focus:border-indigo-500 transition-colors"
                  />
                </div>

                {isEditingTransfer && pairedTxInfo && pairedTxInfo.currency !== editingTx.currency ? (
                  <div>
                    <label className="block text-emerald-400/80 mb-1 font-bold">
                      Karşı Tutar ({pairedTxInfo.currency}) *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={editTargetAmount}
                      onChange={(e) => setEditTargetAmount(e.target.value)}
                      className="w-full bg-emerald-900/10 border border-emerald-500/30 rounded px-3 py-2 text-emerald-400 font-mono text-base focus:outline-none transition-colors"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-slate-400 mb-1 font-bold">İşlem Durumu</label>
                    <select
                      value={editTxStatus}
                      onChange={(e) => setEditTxStatus(e.target.value)}
                      className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors"
                    >
                      <option value="completed">Tamamlandı (Hesaba İşlendi)</option>
                      <option value="pending">Bekleyen Provizyon</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => { setIsTxEditModalOpen(false); setEditingTx(null) }}
                  className="px-4 py-2 rounded text-slate-400 hover:bg-slate-800 transition-colors text-xs"
                >
                  İptal
                </button>
                <button
                  type="submit"
                  className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2 rounded font-medium transition-all active:scale-95 shadow-lg shadow-indigo-900/20 text-xs flex items-center gap-1.5"
                >
                  <CheckCircle size={14} /> Değişiklikleri Kaydet
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- HESAP EKLEME / DÜZENLEME MODALI --- */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200" style={{ zIndex: 99999 }}>
          <div className="bg-[#0f172a] border border-slate-800 rounded-xl w-full max-w-sm p-5 shadow-2xl animate-in zoom-in-95 duration-200">
            <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2"><Landmark size={16} className="text-indigo-500" /> {editingId ? 'Hesabı Düzenle' : 'Yeni Banka Hesabı Oluştur'}</h3>
            <form onSubmit={handleSaveBank} className="space-y-3 text-[11px]">
              
              <div>
                <label className="block text-slate-400 mb-1 font-bold">Hesap Sahibi / Merkez</label>
                <select value={bankCompanyId} onChange={(e) => setBankCompanyId(e.target.value)} className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors">
                   <option value="common">🌍 Ortak / Bağımsız Hesap</option>
                   <optgroup label="Ticari Şirketler">{companies.filter(c => !c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
                   <optgroup label="Şahsi Merkezler">{companies.filter(c => c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
                </select>
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-bold">Hesap Türü / Amacı</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setIsInvestment(false)}
                    className={`py-2 px-3 rounded-lg border text-left transition-all flex flex-col gap-0.5 cursor-pointer ${!isInvestment ? 'bg-indigo-600/20 border-indigo-500/60 text-white shadow-sm shadow-indigo-900/40' : 'bg-[#070b14] border-slate-700 text-slate-400 hover:border-slate-600'}`}
                  >
                    <span className="font-bold text-[11px] flex items-center gap-1.5">
                      <Landmark size={12} className={!isInvestment ? 'text-indigo-400' : 'text-slate-500'} /> Vadesiz / Ticari
                    </span>
                    <span className="text-[9px] text-slate-500">Standart nakit & POS</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsInvestment(true)}
                    className={`py-2 px-3 rounded-lg border text-left transition-all flex flex-col gap-0.5 cursor-pointer ${isInvestment ? 'bg-emerald-600/20 border-emerald-500/60 text-white shadow-sm shadow-emerald-950/40' : 'bg-[#070b14] border-slate-700 text-slate-400 hover:border-slate-600'}`}
                  >
                    <span className="font-bold text-[11px] flex items-center gap-1.5">
                      <TrendingUp size={12} className={isInvestment ? 'text-emerald-400' : 'text-slate-500'} /> Vadeli / Yatırım
                    </span>
                    <span className="text-[9px] text-slate-500">Günlük faiz & getiri</span>
                  </button>
                </div>
              </div>

              <div><label className="block text-slate-400 mb-1">Banka Adı *</label><input type="text" required placeholder="Örn: Garanti BBVA" value={bankName} onChange={(e) => setBankName(e.target.value)} className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors" /></div>
              <div><label className="block text-slate-400 mb-1">Hesap Adı / Türü *</label><input type="text" required placeholder="Örn: Şirket Vadesiz, Döviz Hesabı" value={accountName} onChange={(e) => setAccountName(e.target.value)} className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none transition-colors" /></div>
              
              <div className="flex gap-2">
                <div className="w-1/2">
                  <label className="block text-slate-400 mb-1">Para Birimi</label>
                  <select disabled={!!editingId} value={currency} onChange={(e) => setCurrency(e.target.value as any)} className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none disabled:opacity-50 transition-colors"><option value="TRY">TRY (₺)</option><option value="USD">USD ($)</option><option value="EUR">EUR (€)</option></select>
                </div>
                <div className="w-1/2">
                  <label className="block text-slate-400 mb-1">Açılış Bakiyesi (±)</label>
                  <input type="number" step="0.01" placeholder="0.00 (Eksi için - girin)" value={openingBalance} onChange={(e) => handleOpeningBalanceChange(e.target.value)} className={`w-full bg-[#070b14] border rounded px-3 py-2 font-mono focus:outline-none transition-colors ${parseFloat(openingBalance) < 0 ? 'border-rose-500/60 text-rose-400 focus:border-rose-500' : 'border-slate-700 text-white focus:border-indigo-500'}`} />
                </div>
              </div>

              {openingBalance !== '' && !isNaN(parseFloat(openingBalance)) && parseFloat(openingBalance) !== 0 && (
                <div className="space-y-2 mb-3 animate-in fade-in duration-200">
                  <div className={`p-2 rounded-lg border text-[10px] flex items-center justify-between ${
                    parseFloat(openingBalance) < 0
                      ? 'bg-rose-950/30 border-rose-500/30 text-rose-300'
                      : 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                  }`}>
                    <span>
                      {parseFloat(openingBalance) < 0
                        ? `Eksi / KMH Devir Bakiyesi: ${formatMoney(Math.abs(parseFloat(openingBalance)), currency).formatted}`
                        : `Pozitif Açılış Bakiyesi: ${formatMoney(parseFloat(openingBalance), currency).formatted}`}
                    </span>
                    <span className={`font-mono font-bold px-1.5 py-0.5 rounded text-[9px] ${
                      parseFloat(openingBalance) < 0 ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'
                    }`}>
                      {parseFloat(openingBalance) < 0 ? 'Çıkış / Eksi (-)' : 'Giriş / Artı (+)'}
                    </span>
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">Açılış / Devir Tarihi</label>
                    <input type="date" required value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white text-xs focus:outline-none focus:border-indigo-500 transition-colors" style={{ colorScheme: 'dark' }} />
                  </div>
                </div>
              )}

              {/* KMH / EK HESAP LİMİTİ ALANI */}
              <div className="p-2.5 rounded-lg border border-amber-500/25 bg-amber-950/10 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-amber-300 flex items-center gap-1.5">
                    <Wallet size={12} className="text-amber-400" /> KMH / Ek Hesap Limiti (Opsiyonel)
                  </span>
                  <span className="text-[9px] text-slate-500">İkisinden birini girebilirsiniz</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Tanımlı Toplam KMH</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="0.00"
                      value={kmhLimit}
                      onChange={(e) => handleKmhLimitChange(e.target.value)}
                      className="w-full bg-[#070b14] border border-slate-700 rounded px-2.5 py-1.5 text-amber-300 font-mono text-xs focus:outline-none focus:border-amber-500 transition-colors"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-amber-300/90 font-semibold mb-1">Kullanılabilir KMH</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="0.00"
                      value={availableKmhInput}
                      onChange={(e) => handleAvailableKmhChange(e.target.value)}
                      className="w-full bg-[#070b14] border border-amber-500/40 rounded px-2.5 py-1.5 text-emerald-300 font-mono text-xs focus:outline-none focus:border-amber-400 transition-colors"
                    />
                  </div>
                </div>
                {parseFloat(kmhLimit) > 0 && (() => {
                  const totalKmh = Math.max(0, parseFloat(kmhLimit) || 0)
                  const resultingBal = getModalNonOpeningBalance() + (parseFloat(openingBalance) || 0)
                  const usedKmh = resultingBal < 0 ? Math.abs(resultingBal) : 0
                  const availKmh = Math.max(0, totalKmh - usedKmh)
                  const totalSpendable = Math.max(0, resultingBal + totalKmh)
                  return (
                    <div className="pt-1.5 border-t border-amber-500/20 text-[9px] font-mono flex flex-col gap-0.5 text-slate-300">
                      <div className="flex justify-between">
                        <span className="text-slate-400">Tanımlı KMH Tavanı:</span>
                        <span className="text-amber-300 font-bold">{formatMoney(totalKmh, currency).formatted}</span>
                      </div>
                      {usedKmh > 0 && (
                        <div className="flex justify-between">
                          <span className="text-slate-400">Kullanılan KMH Borcu:</span>
                          <span className="text-rose-400 font-bold">-{formatMoney(usedKmh, currency).formatted}</span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span className="text-slate-400">Kalan Kullanılabilir KMH:</span>
                        <span className="text-emerald-400 font-bold">{formatMoney(availKmh, currency).formatted}</span>
                      </div>
                      <div className="flex justify-between pt-0.5 border-t border-slate-800/80">
                        <span className="text-cyan-300 font-sans font-semibold">Toplam Kullanılabilir (Bakiye + KMH):</span>
                        <span className="text-cyan-300 font-bold">{formatMoney(totalSpendable, currency).formatted}</span>
                      </div>
                    </div>
                  )
                })()}
              </div>

              <div><label className="block text-slate-400 mb-1">IBAN No</label><input type="text" value={iban} onChange={(e) => setIban(e.target.value.toUpperCase())} placeholder="TR..." className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none font-mono tracking-wider uppercase transition-colors" /></div>

              <div>
                <label className="block text-slate-400 mb-1 font-bold flex items-center gap-1.5">
                  <Palette size={13} className="text-indigo-400" /> Kart Teması / Rengi
                </label>
                <select 
                  value={accountColor} 
                  onChange={(e) => setAccountColor(e.target.value)} 
                  className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors"
                >
                  {CARD_COLORS.map((col) => (
                    <option key={col.value} value={col.value}>{col.label}</option>
                  ))}
                </select>
                <div className="mt-2 p-2 rounded-lg border border-slate-700/60 bg-[#070b14] flex items-center justify-between">
                  <span className="text-[10px] text-slate-400 font-medium">Tema Görünümü:</span>
                  <div className={`h-6 px-3 rounded-md bg-gradient-to-r ${accountColor} border border-white/20 flex items-center shadow-sm`}>
                    <span className="text-[10px] font-bold text-white tracking-wide">
                      {CARD_COLORS.find(c => c.value === accountColor)?.label || 'Varsayılan'}
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex justify-end gap-2 mt-4 pt-3 border-t border-slate-800"><button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-1.5 rounded text-slate-400 hover:bg-slate-800 transition-colors">İptal</button><button type="submit" className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-1.5 rounded font-medium transition-all active:scale-95 shadow-lg shadow-indigo-900/20">Kaydet</button></div>
            </form>
          </div>
        </div>
      )}

      {/* --- GÜNLÜK FAİZ / GETİRİ EKLEME MODALI --- */}
      {isInterestModalOpen && selectedBank && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200" style={{ zIndex: 99999 }}>
          <div className="bg-[#0f172a] border border-emerald-900/60 rounded-2xl w-full max-w-md shadow-2xl animate-in zoom-in-95 duration-200 overflow-hidden">
            {/* Modal Başlığı */}
            <div className="p-4 bg-gradient-to-r from-emerald-950/50 via-slate-900 to-[#0a0f1d] border-b border-emerald-900/40 flex justify-between items-center">
              <div>
                <h3 className="text-sm font-bold text-emerald-400 flex items-center gap-2">
                  <TrendingUp size={18} /> Günlük Faiz / Getiri Ekle
                </h3>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  {selectedBank.bank_name} - {selectedBank.account_name}
                </p>
              </div>
              <button 
                type="button" 
                onClick={() => setIsInterestModalOpen(false)} 
                className="text-slate-400 hover:text-white transition p-1 hover:bg-slate-800 rounded"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveInterest} className="p-5 space-y-4 text-[11px]">
              {/* Hesap Bakiye Bilgi Kartı */}
              <div className="bg-[#070b14] border border-slate-800 p-3 rounded-xl flex items-center justify-between">
                <div>
                  <span className="block text-[9px] text-slate-500 font-bold uppercase tracking-wider">Faiz İşletilecek Bakiye</span>
                  <span className="text-[11px] text-slate-300 font-medium">Hesap Mevcudu</span>
                </div>
                <div className="text-right">
                  <span className="text-lg font-black font-mono text-emerald-400">
                    {formatMoney(selectedBank.balance, selectedBank.currency).formatted}
                  </span>
                </div>
              </div>

              {/* Hızlı Getiri Hesaplayıcı (Opsiyonel / Akıllı) */}
              <div className="bg-gradient-to-br from-emerald-950/20 to-slate-900 border border-emerald-500/20 rounded-xl p-3 space-y-2.5">
                <div className="flex items-center justify-between text-emerald-400 font-bold text-[10px]">
                  <span className="flex items-center gap-1.5"><Calculator size={13} /> Otomatik Getiri Hesaplayıcı</span>
                  <span className="text-[9px] text-slate-500 font-normal">Opsiyonel</span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-slate-400 text-[9px] mb-1">Yıllık Oran (%)</label>
                    <input
                      type="number"
                      step="0.01"
                      placeholder="Örn: 48"
                      value={interestAnnualRate}
                      onChange={(e) => setInterestAnnualRate(e.target.value)}
                      className="w-full bg-[#070b14] border border-slate-700 rounded px-2 py-1.5 text-white font-mono text-xs focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 text-[9px] mb-1">Gün Sayısı</label>
                    <div className="flex gap-1">
                      {[
                        { label: '1G', val: '1' },
                        { label: '2G', val: '2' },
                        { label: '3G (Hft)', val: '3' }
                      ].map(d => (
                        <button
                          key={d.val}
                          type="button"
                          onClick={() => setInterestDays(d.val)}
                          className={`flex-1 py-1 rounded text-[9px] font-bold border transition ${interestDays === d.val ? 'bg-emerald-600 text-white border-emerald-500' : 'bg-[#070b14] text-slate-400 border-slate-700 hover:border-slate-500'}`}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="block text-slate-400 text-[9px] mb-1">Stopaj (%)</label>
                    <div className="flex gap-1">
                      {['0', '5', '7.5', '10'].map(t => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setWithholdingTaxRate(t)}
                          className={`flex-1 py-1 rounded text-[8px] font-bold border transition ${withholdingTaxRate === t ? 'bg-indigo-600 text-white border-indigo-500' : 'bg-[#070b14] text-slate-400 border-slate-700 hover:border-slate-500'}`}
                        >
                          %{t}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Canlı Hesap Özeti */}
                {(() => {
                  const calc = calculateEstimatedInterest(selectedBank.balance, interestAnnualRate, interestDays, withholdingTaxRate)
                  if (calc.gross <= 0) return null
                  return (
                    <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between">
                      <div className="text-[9px] text-slate-400">
                        <span>Brüt: {formatMoney(calc.gross, selectedBank.currency).formatted}</span>
                        {calc.taxAmount > 0 && <span className="ml-2 text-rose-400">Stopaj: -{formatMoney(calc.taxAmount, selectedBank.currency).formatted}</span>}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setInterestAmount(calc.net.toFixed(2))
                          toast.success('Hesaplanan net faiz tutara aktarıldı')
                        }}
                        className="bg-emerald-600/30 hover:bg-emerald-600 border border-emerald-500/50 text-emerald-200 hover:text-white px-2.5 py-1 rounded text-[10px] font-bold transition flex items-center gap-1 cursor-pointer active:scale-95"
                      >
                        <Sparkles size={11} /> Net {formatMoney(calc.net, selectedBank.currency).formatted} Aktar
                      </button>
                    </div>
                  )
                })()}
              </div>

              {/* Form Alanları */}
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-300 font-bold mb-1">İşlem / Valör Tarihi *</label>
                    <input
                      type="date"
                      required
                      value={interestDate}
                      onChange={(e) => {
                        setInterestDate(e.target.value)
                        setInterestDesc(`Günlük Faiz Geliri (${formatDateTR(e.target.value)})`)
                      }}
                      className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-emerald-500 transition-colors"
                      style={{ colorScheme: 'dark' }}
                    />
                  </div>

                  <div>
                    <label className="block text-emerald-400 font-bold mb-1">
                      Net Faiz Tutarı ({selectedBank.currency}) *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      placeholder="0.00"
                      value={interestAmount}
                      onChange={(e) => setInterestAmount(e.target.value)}
                      className="w-full bg-[#070b14] border border-emerald-500/50 rounded px-3 py-2 text-emerald-400 font-mono text-base font-bold focus:outline-none focus:border-emerald-400 transition-colors"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-slate-300 font-bold mb-1">Açıklama *</label>
                  <input
                    type="text"
                    required
                    value={interestDesc}
                    onChange={(e) => setInterestDesc(e.target.value)}
                    className="w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-emerald-500 transition-colors"
                    placeholder="Örn: Günlük Faiz Geliri (26.09.2026)"
                  />
                </div>
              </div>

              {/* Alt Butonlar */}
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsInterestModalOpen(false)}
                  className="px-4 py-2 rounded text-slate-400 hover:bg-slate-800 transition-colors text-xs"
                >
                  İptal
                </button>
                <button
                  type="submit"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2 rounded-lg font-bold transition-all active:scale-95 shadow-lg shadow-emerald-900/30 text-xs flex items-center gap-1.5"
                >
                  <TrendingUp size={15} /> Faizi Hesaba Ekle (+)
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <BankStatementExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        banks={banks}
        initialBankId={selectedBankId}
        companies={companies}
      />

      <style jsx global>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(15px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes fadeInDown {
          from { opacity: 0; transform: translateY(-15px); }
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