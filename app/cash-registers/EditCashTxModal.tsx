'use client'

import { useState } from 'react'
import toast from 'react-hot-toast'
import { Edit3, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { logActivity } from '@/lib/audit'

type Company = { id: string; name: string; is_personal: boolean }

export type EditableCashTx = {
  id: string
  cash_register_id: string
  company_id?: string | null
  tx_date: string
  description: string
  tx_type: 'in' | 'out'
  amount: number
  currency: string
  is_transfer: boolean
  transfer_id?: string
}

type Leg = { table: 'cash_transactions' | 'bank_transactions'; id: string; accountId: string; amount: number; currency: string | null }

const OPENING_DESCRIPTIONS = ['Açılış Bakiyesi / Devir', 'Dönem Başı Devir Borcu']

const SOURCE_TABLES: Record<string, { table: string; module: string }> = {
  'SUPP-': { table: 'supplier_transactions', module: 'Tedarikçiler' },
  'CUST-': { table: 'customer_transactions', module: 'Müşteriler' },
  'EXP-': { table: 'expense_transactions', module: 'Giderler' },
  'SUB-': { table: 'credit_subscriptions', module: 'Abonelik' },
}

const LOCKED_PREFIXES: Record<string, string> = {
  'POS-': 'Mağaza (POS)',
  'PARTNER-': 'Çözüm Ortakları',
  'LOAN-': 'Krediler',
  'SRV-': 'Teknik Servis',
}

// Başka modülden yansıyan hareket kaynağından düzenlenir; burada düzenlenirse kaynakla ayrışır.
export async function getCashTxEditBlockReason(tx: EditableCashTx): Promise<string | null> {
  if (OPENING_DESCRIPTIONS.includes(tx.description)) {
    return 'Açılış bakiyesi, kasa adının yanındaki düzenle (kalem) butonundan değiştirilir.'
  }
  const trf = tx.transfer_id || ''
  for (const [prefix, label] of Object.entries(LOCKED_PREFIXES)) {
    if (trf.startsWith(prefix)) return `Bu işlem ${label} modülünden otomatik yansımıştır. Lütfen o modülden düzenleyin.`
  }
  for (const [prefix, src] of Object.entries(SOURCE_TABLES)) {
    if (!trf.startsWith(prefix)) continue
    const srcId = trf.slice(prefix.length)
    const { data } = await supabase.from(src.table).select('id').eq('id', srcId).maybeSingle()
    if (data) return `Bu işlem ${src.module} modülünden otomatik yansımıştır. Lütfen o modülden düzenleyin.`
  }
  return null
}

async function fetchTransferLegs(transferId: string): Promise<Leg[]> {
  const [{ data: cashLegs }, { data: bankLegs }] = await Promise.all([
    supabase.from('cash_transactions').select('id, cash_register_id, amount, currency').eq('transfer_id', transferId),
    supabase.from('bank_transactions').select('id, bank_account_id, amount, currency').eq('transfer_id', transferId),
  ])
  return [
    ...(cashLegs || []).map(l => ({ table: 'cash_transactions' as const, id: l.id, accountId: l.cash_register_id, amount: Number(l.amount), currency: l.currency })),
    ...(bankLegs || []).map(l => ({ table: 'bank_transactions' as const, id: l.id, accountId: l.bank_account_id, amount: Number(l.amount), currency: l.currency })),
  ]
}

type Props = {
  tx: EditableCashTx
  companies: Company[]
  onClose: () => void
  onSaved: () => void
  recalcCash: (id: string) => Promise<void>
  recalcBank: (id: string) => Promise<void>
}

const inputCls = 'w-full bg-[#070b14] border border-slate-700 rounded px-3 py-2 text-white focus:outline-none focus:border-emerald-500 transition-colors'

export default function EditCashTxModal({ tx, companies, onClose, onSaved, recalcCash, recalcBank }: Props) {
  const isTransfer = tx.is_transfer && !!tx.transfer_id
  const [date, setDate] = useState(tx.tx_date)
  const [companyId, setCompanyId] = useState(tx.company_id || 'common')
  const [txType, setTxType] = useState<'in' | 'out'>(tx.tx_type)
  const [desc, setDesc] = useState(tx.description)
  const [amount, setAmount] = useState(String(tx.amount))
  const [saving, setSaving] = useState(false)

  async function saveTransfer(newAmount: number) {
    const legs = await fetchTransferLegs(tx.transfer_id!)
    const amountChanged = Math.abs(newAmount - Number(tx.amount)) > 0.001
    const sameAmountLegs = legs.every(l => Math.abs(l.amount - Number(tx.amount)) < 0.001 && (l.currency || tx.currency) === tx.currency)
    if (amountChanged && !sameAmountLegs) {
      throw new Error('Bu transferin karşı tarafı farklı para birimi/kurla kaydedilmiş; tutarı değiştirmek için transferi silip yeniden girin.')
    }
    for (const leg of legs) {
      const patch: Record<string, unknown> = { tx_date: date }
      if (amountChanged) patch.amount = newAmount
      if (leg.id === tx.id) Object.assign(patch, { description: desc.trim() || tx.description, company_id: companyId === 'common' ? null : companyId })
      const { error } = await supabase.from(leg.table).update(patch).eq('id', leg.id)
      if (error) throw error
    }
    for (const leg of legs) {
      if (leg.table === 'cash_transactions') await recalcCash(leg.accountId)
      else await recalcBank(leg.accountId)
    }
  }

  async function saveSingle(newAmount: number) {
    const { error } = await supabase.from('cash_transactions').update({
      tx_date: date,
      company_id: companyId === 'common' ? null : companyId,
      tx_type: txType,
      description: desc.trim() || (txType === 'in' ? 'Nakit Girişi' : 'Nakit Çıkışı'),
      amount: newAmount,
    }).eq('id', tx.id)
    if (error) throw error
    await recalcCash(tx.cash_register_id)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const newAmount = parseFloat(amount.replace(',', '.'))
    if (!newAmount || newAmount <= 0 || !date) return toast.error('Tarih ve geçerli bir tutar girin.')
    setSaving(true)
    try {
      if (isTransfer) await saveTransfer(newAmount)
      else await saveSingle(newAmount)
      const { data: after } = await supabase.from('cash_transactions').select('*').eq('id', tx.id).maybeSingle()
      await logActivity(isTransfer ? 'cash_transfer' : 'cash_tx', 'UPDATE', `Kasa hareketi düzenlendi: ${after?.description || tx.description}`, tx.id, newAmount, tx.currency, tx, after, after?.company_id ?? null)
      toast.success('Hareket güncellendi, bakiyeler yeniden hesaplandı.')
      onSaved()
    } catch (err) {
      console.error('Kasa hareketi düzenleme hatası:', err)
      toast.error('Güncellenemedi: ' + (err instanceof Error ? err.message : String(err)))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200" style={{ zIndex: 99999 }}>
      <div className="bg-[#0f172a] border border-slate-800 rounded-xl w-full max-w-md p-5 shadow-2xl animate-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-bold text-white flex items-center gap-2"><Edit3 size={16} className="text-emerald-500" /> Kasa Hareketini Düzenle</h3>
          <button onClick={onClose} className="text-slate-500 hover:text-white"><X size={16} /></button>
        </div>
        {isTransfer && (
          <p className="mb-3 text-[10px] text-amber-300/90 bg-amber-500/10 border border-amber-500/20 rounded px-2.5 py-2 leading-relaxed">
            Bu bir transfer. Tarih ve tutar karşı hesaptaki hareketle birlikte güncellenir; yön değiştirilemez.
          </p>
        )}
        <form onSubmit={handleSubmit} className="space-y-3 text-[11px]">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-400 mb-1">Tarih *</label>
              <input type="date" required value={date} onChange={e => setDate(e.target.value)} className={inputCls} style={{ colorScheme: 'dark' }} />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">İşlem Yönü</label>
              <select value={txType} disabled={isTransfer} onChange={e => setTxType(e.target.value as 'in' | 'out')} className={`${inputCls} disabled:opacity-50`}>
                <option value="in">Giriş / Gelir (+)</option>
                <option value="out">Çıkış / Gider (-)</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-slate-400 mb-1">İlgili Merkez</label>
            <select value={companyId} onChange={e => setCompanyId(e.target.value)} className={inputCls}>
              <option value="common">🌍 Ortak / Bağımsız</option>
              <optgroup label="Ticari Şirketler">{companies.filter(c => !c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
              <optgroup label="Şahsi Merkezler">{companies.filter(c => c.is_personal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
            </select>
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Açıklama</label>
            <input type="text" value={desc} onChange={e => setDesc(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Tutar ({tx.currency}) *</label>
            <input type="number" step="0.01" min="0.01" required value={amount} onChange={e => setAmount(e.target.value)} className={`${inputCls} font-mono`} />
          </div>
          <div className="flex gap-2 pt-2">
            <button type="button" onClick={onClose} className="flex-1 px-4 py-2 rounded-lg text-slate-300 bg-slate-800 hover:bg-slate-700 font-medium transition-colors">Vazgeç</button>
            <button type="submit" disabled={saving} className="flex-1 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold transition-colors disabled:opacity-50">{saving ? 'Kaydediliyor…' : 'Kaydet'}</button>
          </div>
        </form>
      </div>
    </div>
  )
}
