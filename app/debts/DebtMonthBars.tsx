'use client'

import { useState } from 'react'
import { formatMoney } from '@/lib/utils'
import { monthLabel, type DebtItem, type DebtKind } from '@/lib/debt-schedule'
import { KIND_ORDER, KIND_STYLES } from './debt-ui'

export interface MonthBucket {
  key: string
  isOverdue: boolean
  total: number
  byKind: Record<DebtKind, number>
  count: number
}

export function bucketByMonth(items: DebtItem[], today: string, monthKeys: string[]): MonthBucket[] {
  const empty = (): Record<DebtKind, number> => ({ loan: 0, card: 0, recurring: 0 })
  const overdue: MonthBucket = { key: 'overdue', isOverdue: true, total: 0, byKind: empty(), count: 0 }
  const buckets = new Map(monthKeys.map(k => [k, { key: k, isOverdue: false, total: 0, byKind: empty(), count: 0 } as MonthBucket]))
  for (const item of items) {
    const target = item.dueDate < today ? overdue : buckets.get(item.dueDate.substring(0, 7))
    if (!target) continue
    target.total += item.amountTRY
    target.byKind[item.kind] += item.amountTRY
    target.count += 1
  }
  const list = Array.from(buckets.values())
  return overdue.count > 0 ? [overdue, ...list] : list
}

interface Props {
  buckets: MonthBucket[]
  selected: string | null
  onSelect: (key: string | null) => void
}

export default function DebtMonthBars({ buckets, selected, onSelect }: Props) {
  const max = Math.max(1, ...buckets.map(b => b.total))
  // Fareyle üzerine gelinen çubuk ve dilim (gecikmiş çubukta dilim yok → 'all').
  const [hover, setHover] = useState<{ key: string; kind: DebtKind | 'all' } | null>(null)
  return (
    <div className="bg-[#0d1322] border border-slate-800/80 rounded-2xl p-4">
      <div className="flex items-center justify-between mb-3">
        <div>
          <h2 className="text-xs font-black text-white tracking-wider uppercase">Aylık Ödeme Yükü</h2>
          <p className="text-[10px] text-slate-500">Bir aya tıklayarak listeyi o aya daraltın</p>
        </div>
        <div className="flex items-center gap-3">
          {KIND_ORDER.map(k => (
            <span key={k} className="flex items-center gap-1.5 text-[10px] text-slate-400">
              <span className={`w-2 h-2 rounded-sm ${KIND_STYLES[k].bar}`} />{KIND_STYLES[k].label}
            </span>
          ))}
          {selected && (
            <button onClick={() => onSelect(null)} className="text-[10px] font-bold text-indigo-300 hover:text-white bg-indigo-500/10 border border-indigo-500/30 rounded-lg px-2 py-0.5 cursor-pointer">
              Tüm aylar
            </button>
          )}
        </div>
      </div>
      <div className="flex items-end gap-1.5 h-40">
        {buckets.map((b, idx) => {
          const isSelected = selected === b.key
          const dimmed = selected !== null && !isSelected
          return (
            <button
              key={b.key}
              onClick={() => onSelect(isSelected ? null : b.key)}
              className={`group flex-1 min-w-0 h-full flex flex-col items-center justify-end gap-1 cursor-pointer transition-opacity ${dimmed ? 'opacity-35 hover:opacity-70' : ''}`}
            >
              <span className={`text-[9px] font-mono font-bold whitespace-nowrap ${b.isOverdue ? 'text-rose-300' : 'text-slate-400 group-hover:text-white'}`}>
                {b.total > 0 ? compact(b.total) : ''}
              </span>
              <div className="relative w-full max-w-[44px] flex flex-col justify-end" style={{ height: `${Math.max(3, (b.total / max) * 100)}%` }} onMouseLeave={() => setHover(null)}>
                {hover?.key === b.key && b.total > 0 && <SegmentTooltip bucket={b} active={hover.kind} align={idx < 2 ? 'left' : idx >= buckets.length - 2 ? 'right' : 'center'} />}
                <div className={`w-full h-full rounded-t-md overflow-hidden flex flex-col-reverse transition-all ${isSelected ? 'ring-2 ring-white/70' : ''} ${b.total === 0 ? 'bg-slate-800/50' : ''}`}>
                  {b.isOverdue ? (
                    <div className="w-full h-full bg-rose-500 hover:brightness-125" onMouseEnter={() => setHover({ key: b.key, kind: 'all' })} />
                  ) : (
                    KIND_ORDER.map(k => b.byKind[k] > 0 && (
                      <div
                        key={k}
                        onMouseEnter={() => setHover({ key: b.key, kind: k })}
                        className={`${KIND_STYLES[k].bar} transition-[filter,opacity] ${hover?.key === b.key ? (hover.kind === k ? 'brightness-125' : 'opacity-50') : ''}`}
                        style={{ height: `${(b.byKind[k] / b.total) * 100}%` }}
                      />
                    ))
                  )}
                </div>
              </div>
              <span className={`text-[10px] font-bold whitespace-nowrap ${b.isOverdue ? 'text-rose-400' : isSelected ? 'text-white' : 'text-slate-500'}`}>
                {b.isOverdue ? 'Gecikmiş' : monthLabel(b.key, true)}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

// Çubuğun üstünde açılan kart: her rengin (türün) kendi tutarı; üzerine gelinen dilim vurgulu.
// Kenardaki çubuklarda kart kartın dışına taşmasın diye sola/sağa hizalanır.
const ALIGN = { left: 'left-0', right: 'right-0', center: 'left-1/2 -translate-x-1/2' }

function SegmentTooltip({ bucket, active, align }: { bucket: MonthBucket; active: DebtKind | 'all'; align: keyof typeof ALIGN }) {
  return (
    <div className={`pointer-events-none absolute bottom-full ${ALIGN[align]} mb-2 z-30 min-w-[170px] rounded-xl border border-slate-700 bg-[#0a0f1d]/95 backdrop-blur-md shadow-2xl px-3 py-2 text-left`}>
      <div className={`text-[10px] font-black uppercase tracking-wider mb-1.5 ${bucket.isOverdue ? 'text-rose-300' : 'text-slate-300'}`}>
        {bucket.isOverdue ? 'Gecikmiş ödemeler' : monthLabel(bucket.key)}
      </div>
      <div className="space-y-1">
        {KIND_ORDER.filter(k => bucket.byKind[k] > 0).map(k => {
          const on = active === 'all' || active === k
          return (
            <div key={k} className={`flex items-center justify-between gap-3 text-[11px] ${on ? 'text-white font-bold' : 'text-slate-500'}`}>
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <span className={`w-2 h-2 rounded-sm ${bucket.isOverdue ? 'bg-rose-500' : KIND_STYLES[k].bar}`} />
                {KIND_STYLES[k].label}
              </span>
              <span className="font-mono whitespace-nowrap">{formatMoney(bucket.byKind[k]).formatted}</span>
            </div>
          )
        })}
      </div>
      <div className="mt-1.5 pt-1.5 border-t border-slate-800 flex items-center justify-between gap-3 text-[10px] text-slate-400">
        <span>Toplam · {bucket.count} ödeme</span>
        <span className="font-mono font-bold text-slate-200 whitespace-nowrap">{formatMoney(bucket.total).formatted}</span>
      </div>
    </div>
  )
}

function compact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}M`
  if (value >= 1_000) return `${(value / 1_000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}B`
  return value.toLocaleString('tr-TR', { maximumFractionDigits: 0 })
}
