'use client'

import { useCallback, useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetch-all'
import { addMonths, monthKeyOf, toISO, type BankRow, type CardRow, type CardTxRow, type ExpenseRow, type LoanRow, type Rates, type ScheduleInput, type SupplierRow, type TemplateRow } from '@/lib/debt-schedule'

const FALLBACK_RATES: Rates = { USD: 34.25, EUR: 37.8 }
const TEMPLATE_PREFIX = 'REC_TEMPLATE::'

async function fetchRates(): Promise<Rates> {
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD', { cache: 'no-store' })
    const data = await res.json()
    const usd = Number(data?.rates?.TRY)
    const eurPerUsd = Number(data?.rates?.EUR)
    if (usd > 0 && eurPerUsd > 0) return { USD: usd, EUR: usd / eurPerUsd }
  } catch (err) {
    console.error('Kur alınamadı, yedek kur kullanılıyor:', err)
  }
  return FALLBACK_RATES
}

function parseTemplates(rows: { id: string; name: string; created_at?: string }[]): TemplateRow[] {
  const list: TemplateRow[] = []
  for (const row of rows) {
    try {
      const p = JSON.parse(row.name.slice(TEMPLATE_PREFIX.length))
      list.push({
        id: row.id,
        title: p.title || 'Sabit Gider',
        company_id: p.company_id || null,
        category_id: p.category_id || '',
        amount: Number(p.amount) || 0,
        currency: p.currency || 'TRY',
        due_day: p.due_day !== undefined && p.due_day !== null ? Number(p.due_day) : 1,
        note: p.note || '',
        start_month: p.start_month,
        skipped_months: Array.isArray(p.skipped_months) ? p.skipped_months : [],
        created_at: row.created_at,
      })
    } catch {
      console.error('Bozuk sabit gider şablonu atlandı:', row.id)
    }
  }
  return list
}

// Tedarikçide company_id kolonu yok; merkez tax_number alanında uuid olarak tutuluyor (suppliers/page.tsx ile aynı kural).
function supplierCompanyId(s: { company_id?: string | null; tax_number?: string | null }): string | null {
  if (s.company_id) return s.company_id
  return s.tax_number && s.tax_number.includes('-') ? s.tax_number : null
}

async function fetchScheduleInput(): Promise<ScheduleInput | null> {
  try {
    const today = toISO(new Date())
    const expensesFrom = `${addMonths(monthKeyOf(today), -4)}-01`
    const [rates, loans, cards, cardTxs, templates, expenses, suppliers, banks] = await Promise.all([
      fetchRates(),
      supabase.from('bank_loans').select('id, bank_name, loan_name, company_id, currency, status, installments_plan').eq('status', 'active'),
      supabase.from('credit_cards').select('id, name, cutoff_day, due_day, company_id'),
      fetchAllRows((from, to) => supabase.from('card_transactions').select('card_id, tx_date, tx_type, amount').order('id').range(from, to)),
      supabase.from('expense_categories').select('id, name, created_at').like('name', `${TEMPLATE_PREFIX}%`),
      fetchAllRows((from, to) => supabase.from('expense_transactions').select('tx_date, created_at, description, transfer_id, company_id, category_id, amount').gte('tx_date', expensesFrom).order('id').range(from, to)),
      supabase.from('suppliers').select('*'),
      supabase.from('bank_accounts').select('id, bank_name, account_name, balance, kmh_limit, currency, company_id'),
    ])
    const firstError = [loans, cards, cardTxs, templates, expenses, suppliers, banks].find(r => r.error)?.error
    if (firstError) throw firstError
    return {
      today,
      rates,
      loans: (loans.data || []) as LoanRow[],
      cards: (cards.data || []) as CardRow[],
      cardTxs: (cardTxs.data || []) as CardTxRow[],
      templates: parseTemplates(templates.data || []),
      expenses: (expenses.data || []) as ExpenseRow[],
      suppliers: (suppliers.data || []).map(s => ({ id: s.id, company_name: s.company_name, balance: Number(s.balance) || 0, currency: s.currency, company_id: supplierCompanyId(s) })) as SupplierRow[],
      banks: (banks.data || []) as BankRow[],
    }
  } catch (err) {
    console.error('Borç verileri yüklenemedi:', err)
    toast.error('Borç verileri yüklenemedi. Sayfayı yenileyip tekrar deneyin.')
    return null
  }
}

export function useDebtData() {
  const [input, setInput] = useState<ScheduleInput | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    fetchScheduleInput().then(data => {
      if (cancelled) return
      if (data) setInput(data)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [])

  const reload = useCallback(async () => {
    setLoading(true)
    const data = await fetchScheduleInput()
    if (data) setInput(data)
    setLoading(false)
  }, [])

  return { input, loading, reload }
}
