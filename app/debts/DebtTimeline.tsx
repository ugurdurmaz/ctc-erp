'use client'

import Link from 'next/link'
import { ArrowUpRight, CalendarCheck2, Info } from 'lucide-react'
import { formatMoney } from '@/lib/utils'
import { monthLabel, parseISO, TR_WEEKDAYS_SHORT, type DebtItem } from '@/lib/debt-schedule'
import { getDueStatus, KIND_STYLES } from './debt-ui'

interface Group { key: string; title: string; isOverdue: boolean; items: DebtItem[]; total: number }

function groupItems(items: DebtItem[], today: string): Group[] {
  const groups = new Map<string, Group>()
  for (const item of items) {
    const isOverdue = item.dueDate < today
    const key = isOverdue ? 'overdue' : item.dueDate.substring(0, 7)
    if (!groups.has(key)) groups.set(key, { key, title: isOverdue ? 'Gecikmiş Ödemeler' : monthLabel(key), isOverdue, items: [], total: 0 })
    const g = groups.get(key)!
    g.items.push(item)
    g.total += item.amountTRY
  }
  return Array.from(groups.values())
}

interface Props {
  items: DebtItem[]
  today: string
  companyName: (id: string | null) => string | null
}

export default function DebtTimeline({ items, today, companyName }: Props) {
  if (items.length === 0) {
    return (
      <div className="bg-[#0d1322] border border-slate-800/80 rounded-2xl p-10 flex flex-col items-center text-center gap-2">
        <CalendarCheck2 size={36} className="text-emerald-400" />
        <h3 className="text-sm font-black text-white">Bu seçimde planlı ödeme yok</h3>
        <p className="text-xs text-slate-500">Filtreleri değiştirerek diğer ödemeleri görebilirsiniz.</p>
      </div>
    )
  }
  return (
    <div className="space-y-5">
      {groupItems(items, today).map(group => (
        <section key={group.key}>
          <div className={`sticky top-0 z-10 flex items-center justify-between px-1 py-2 backdrop-blur bg-[#070b14]/85 border-b ${group.isOverdue ? 'border-rose-500/40' : 'border-slate-800'}`}>
            <h3 className={`text-xs font-black uppercase tracking-wider ${group.isOverdue ? 'text-rose-300' : 'text-white'}`}>
              {group.title}
              <span className="ml-2 text-[10px] font-bold text-slate-500 normal-case tracking-normal">{group.items.length} ödeme</span>
            </h3>
            <span className={`text-sm font-black font-mono ${group.isOverdue ? 'text-rose-300' : 'text-slate-200'}`}>{formatMoney(group.total).formatted}</span>
          </div>
          <ul className="mt-2 space-y-1.5">
            {group.items.map(item => <DebtRow key={item.id} item={item} today={today} companyName={companyName(item.companyId)} />)}
          </ul>
        </section>
      ))}
    </div>
  )
}

function DebtRow({ item, today, companyName }: { item: DebtItem; today: string; companyName: string | null }) {
  const style = KIND_STYLES[item.kind]
  const status = getDueStatus(today, item.dueDate)
  const Icon = style.icon
  const date = parseISO(item.dueDate)
  return (
    <li className={`group flex items-center gap-3 bg-[#0d1322] hover:bg-[#111a2e] border border-slate-800/80 border-l-4 ${status.overdue ? 'border-l-rose-500' : style.accent} rounded-xl px-3 py-2.5 transition-colors`}>
      <div className="w-12 shrink-0 text-center">
        <div className={`text-xl font-black leading-none ${status.overdue ? 'text-rose-300' : 'text-white'}`}>{date.getDate()}</div>
        <div className="text-[10px] font-bold text-slate-500 uppercase">{TR_WEEKDAYS_SHORT[date.getDay()]}</div>
      </div>
      <div className={`p-2 rounded-lg border shrink-0 ${style.chip}`}><Icon size={16} /></div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[13px] font-bold text-slate-100 truncate">{item.title}</span>
          {companyName && <span className="hidden md:inline text-[9px] font-bold text-slate-400 bg-slate-800/70 border border-slate-700 rounded px-1.5 py-0.5 whitespace-nowrap">{companyName}</span>}
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-500 mt-0.5">
          <span className={style.text}>{style.label}</span>
          <span>·</span>
          <span className="truncate">{item.subtitle}</span>
          {item.estimatedDate && (
            <span title="Son ödeme günü kartta tanımlı değil; hesap kesiminden 10 gün sonrası varsayıldı." className="flex items-center gap-0.5 text-slate-500">
              <Info size={11} /> tahmini tarih
            </span>
          )}
        </div>
      </div>
      <span className={`hidden sm:inline text-[10px] font-bold border rounded-full px-2 py-0.5 whitespace-nowrap ${status.className}`}>{status.label}</span>
      <div className="w-32 text-right shrink-0">
        {item.amountUnknown ? (
          <span className="text-[11px] font-bold text-slate-500 italic">Faturaya göre</span>
        ) : (
          <>
            <div className={`text-sm font-black font-mono ${status.overdue ? 'text-rose-300' : 'text-white'}`}>{formatMoney(item.amount, item.currency).formatted}</div>
            {item.currency !== 'TRY' && <div className="text-[10px] text-slate-500 font-mono">≈ {formatMoney(item.amountTRY).formatted}</div>}
          </>
        )}
      </div>
      <Link href={item.href} title="İlgili sayfaya git" className="p-1.5 rounded-lg text-slate-600 group-hover:text-indigo-300 hover:bg-indigo-500/10 transition-colors shrink-0">
        <ArrowUpRight size={15} />
      </Link>
    </li>
  )
}
