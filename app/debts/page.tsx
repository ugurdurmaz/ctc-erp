'use client'

import { useMemo, useState } from 'react'
import { AlertTriangle, CalendarClock, CalendarDays, Loader2, RefreshCw, Wallet, type LucideIcon } from 'lucide-react'
import { useCompany } from '@/lib/company-context'
import { useAuth } from '@/lib/auth-context'
import { formatMoney } from '@/lib/utils'
import { addMonths, buildDebtSchedule, daysBetween, monthKeyOf, SCHEDULE_MONTHS_AHEAD, type DebtKind } from '@/lib/debt-schedule'
import { useDebtData } from './useDebtData'
import DebtMonthBars, { bucketByMonth } from './DebtMonthBars'
import DebtTimeline from './DebtTimeline'
import OpenDebtsPanel from './OpenDebtsPanel'
import { KIND_ORDER, KIND_STYLES } from './debt-ui'

type KindFilter = 'all' | DebtKind

export default function DebtsPage() {
  const { input, loading, reload } = useDebtData()
  const { companies, activeCompanies, matchesCompany, selectedCompanyIds } = useCompany()
  const { profile, isAdmin } = useAuth()
  // Şirkete kısıtlı kullanıcı (örn. kasiyer) yalnız kendi şirketlerinin borçlarını görür; Ortak ve diğer şirketler gizli
  // (kredi kartı / banka kredisi sayfalarıyla aynı kural). Not: kısıt yalnız arayüzde, RLS'te değil (AUDIT S-10/S-11).
  const allowedCompanies = !isAdmin && profile?.allowed_companies?.length ? profile.allowed_companies : null
  const [kindFilter, setKindFilter] = useState<KindFilter>('all')
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null)

  const schedule = useMemo(() => {
    if (!input) return { items: [], openDebts: [] }
    const isAllowed = (companyId: string | null) => !allowedCompanies || (!!companyId && allowedCompanies.includes(companyId))
    const raw = buildDebtSchedule(input)
    return {
      items: raw.items.filter(i => isAllowed(i.companyId) && matchesCompany(i.companyId)),
      openDebts: raw.openDebts.filter(d => isAllowed(d.companyId) && matchesCompany(d.companyId)),
    }
  }, [input, matchesCompany, allowedCompanies])

  const today = input?.today ?? ''
  const monthKeys = useMemo(() => {
    if (!today) return []
    return Array.from({ length: SCHEDULE_MONTHS_AHEAD + 1 }, (_, i) => addMonths(monthKeyOf(today), i))
  }, [today])

  const kindItems = useMemo(() => schedule.items.filter(i => kindFilter === 'all' || i.kind === kindFilter), [schedule.items, kindFilter])
  const buckets = useMemo(() => bucketByMonth(kindItems, today, monthKeys), [kindItems, today, monthKeys])
  const lastMonthKey = monthKeys[monthKeys.length - 1]
  const visibleItems = useMemo(() => kindItems.filter(i => {
    if (selectedMonth === 'overdue') return i.dueDate < today
    if (selectedMonth) return i.dueDate >= today && i.dueDate.startsWith(selectedMonth)
    return i.dueDate.substring(0, 7) <= lastMonthKey
  }), [kindItems, selectedMonth, today, lastMonthKey])

  const kpis = useMemo(() => {
    const sum = (pred: (d: string) => boolean) => schedule.items.filter(i => pred(i.dueDate)).reduce((a, i) => a + i.amountTRY, 0)
    const thisMonth = monthKeyOf(today || '0000-00')
    const committed = schedule.items.filter(i => i.kind !== 'recurring').reduce((a, i) => a + i.amountTRY, 0)
    return {
      overdue: sum(d => d < today),
      thisMonth: sum(d => d >= today && d.startsWith(thisMonth)),
      next30: sum(d => d >= today && daysBetween(today, d) <= 30),
      totalDebt: committed + schedule.openDebts.reduce((a, d) => a + d.amountTRY, 0),
    }
  }, [schedule, today])

  const companyName = (id: string | null) => {
    if (selectedCompanyIds.length === 1) return null
    if (!id) return 'Ortak'
    return companies.find(c => c.id === id)?.name ?? null
  }
  const scopeLabel = activeCompanies.length === 0 ? 'Tüm merkezler' : activeCompanies.map(c => c.name).join(', ')

  return (
    <div className="flex flex-col h-[calc(100vh-32px)] bg-[#070b14] text-slate-100 overflow-hidden">
      <header className="p-4 border-b border-slate-800/80 bg-[#0a0f1d] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-rose-600/15 text-rose-300 rounded-xl border border-rose-500/30"><CalendarClock size={24} /></div>
          <div>
            <h1 className="text-lg font-black tracking-wide text-white">BORÇLAR & ÖDEME TAKVİMİ</h1>
            <p className="text-xs text-slate-400">{scopeLabel} · kredi taksitleri, kart ekstreleri, sabit giderler ve açık bakiyeler</p>
          </div>
        </div>
        <button onClick={reload} disabled={loading} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-700 bg-[#0d1322] text-slate-300 hover:text-white hover:border-indigo-500 transition disabled:opacity-50 cursor-pointer">
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Yenile
        </button>
      </header>

      {loading && !input ? (
        <div className="flex-1 flex items-center justify-center text-slate-400 gap-2 text-sm"><Loader2 className="animate-spin" size={18} /> Borçlar hesaplanıyor…</div>
      ) : (
        <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Kpi icon={AlertTriangle} label="Gecikmiş" value={kpis.overdue} tone="rose" hint={kpis.overdue > 0 ? 'Vadesi geçmiş ödemeler' : 'Gecikmiş ödeme yok'} />
            <Kpi icon={CalendarDays} label="Bu Ay Kalan" value={kpis.thisMonth} tone="amber" hint="Bugünden ay sonuna" />
            <Kpi icon={CalendarClock} label="Önümüzdeki 30 Gün" value={kpis.next30} tone="sky" hint="Bugün dahil 30 gün" />
            <Kpi icon={Wallet} label="Toplam Borç Yükü" value={kpis.totalDebt} tone="indigo" hint="Kredi + kart + tedarikçi + KMH" />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <FilterChip active={kindFilter === 'all'} onClick={() => setKindFilter('all')} label="Tümü" count={schedule.items.length} />
            {KIND_ORDER.map(k => (
              <FilterChip key={k} active={kindFilter === k} onClick={() => setKindFilter(k)} label={KIND_STYLES[k].label} count={schedule.items.filter(i => i.kind === k).length} dot={KIND_STYLES[k].dot} />
            ))}
          </div>

          <DebtMonthBars buckets={buckets} selected={selectedMonth} onSelect={setSelectedMonth} />

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
            <div className="xl:col-span-2"><DebtTimeline items={visibleItems} today={today} companyName={companyName} /></div>
            <OpenDebtsPanel openDebts={schedule.openDebts} companyName={companyName} />
          </div>
        </div>
      )}
    </div>
  )
}

const TONES = {
  rose: 'text-rose-300 bg-rose-500/10 border-rose-500/30',
  amber: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
  sky: 'text-sky-300 bg-sky-500/10 border-sky-500/30',
  indigo: 'text-indigo-300 bg-indigo-500/10 border-indigo-500/30',
}

function Kpi({ icon: Icon, label, value, tone, hint }: { icon: LucideIcon; label: string; value: number; tone: keyof typeof TONES; hint: string }) {
  return (
    <div className="bg-[#0d1322] border border-slate-800/80 rounded-2xl p-3.5 flex items-start gap-3">
      <div className={`p-2 rounded-xl border ${TONES[tone]}`}><Icon size={18} /></div>
      <div className="min-w-0">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">{label}</span>
        <div className={`text-lg font-black font-mono ${TONES[tone].split(' ')[0]}`}>{formatMoney(value).formatted}</div>
        <span className="text-[10px] text-slate-500">{hint}</span>
      </div>
    </div>
  )
}

function FilterChip({ active, onClick, label, count, dot }: { active: boolean; onClick: () => void; label: string; count: number; dot?: string }) {
  return (
    <button onClick={onClick} className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold border transition cursor-pointer ${active ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-[#0d1322] border-slate-700 text-slate-400 hover:text-white'}`}>
      {dot && <span className={`w-2 h-2 rounded-full ${dot}`} />}
      {label}
      <span className={`text-[10px] ${active ? 'text-indigo-200' : 'text-slate-500'}`}>{count}</span>
    </button>
  )
}
