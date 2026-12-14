import { BadgePercent, CreditCard, Repeat, Truck, Landmark, type LucideIcon } from 'lucide-react'
import type { DebtKind, OpenDebtKind } from '@/lib/debt-schedule'
import { daysBetween } from '@/lib/debt-schedule'

export interface KindStyle {
  label: string
  icon: LucideIcon
  bar: string
  dot: string
  text: string
  chip: string
  accent: string
}

export const KIND_STYLES: Record<DebtKind, KindStyle> = {
  loan: { label: 'Kredi Taksiti', icon: BadgePercent, bar: 'bg-indigo-500', dot: 'bg-indigo-400', text: 'text-indigo-300', chip: 'bg-indigo-500/10 text-indigo-300 border-indigo-500/30', accent: 'border-l-indigo-500' },
  card: { label: 'Kredi Kartı', icon: CreditCard, bar: 'bg-fuchsia-500', dot: 'bg-fuchsia-400', text: 'text-fuchsia-300', chip: 'bg-fuchsia-500/10 text-fuchsia-300 border-fuchsia-500/30', accent: 'border-l-fuchsia-500' },
  recurring: { label: 'Sabit Gider', icon: Repeat, bar: 'bg-amber-500', dot: 'bg-amber-400', text: 'text-amber-300', chip: 'bg-amber-500/10 text-amber-300 border-amber-500/30', accent: 'border-l-amber-500' },
}

export const OPEN_KIND_STYLES: Record<OpenDebtKind, { label: string; icon: LucideIcon; text: string; bg: string }> = {
  supplier: { label: 'Tedarikçi', icon: Truck, text: 'text-sky-300', bg: 'bg-sky-500/10 border-sky-500/30' },
  overdraft: { label: 'KMH', icon: Landmark, text: 'text-rose-300', bg: 'bg-rose-500/10 border-rose-500/30' },
}

export const KIND_ORDER: DebtKind[] = ['loan', 'card', 'recurring']

export interface DueStatus { label: string; className: string; overdue: boolean }

export function getDueStatus(today: string, dueDate: string): DueStatus {
  const diff = daysBetween(today, dueDate)
  if (diff < 0) return { label: `${-diff} gün gecikti`, className: 'bg-rose-500/15 text-rose-300 border-rose-500/40', overdue: true }
  if (diff === 0) return { label: 'Bugün', className: 'bg-amber-500/20 text-amber-200 border-amber-400/50 animate-pulse', overdue: false }
  if (diff === 1) return { label: 'Yarın', className: 'bg-amber-500/10 text-amber-300 border-amber-500/30', overdue: false }
  if (diff <= 7) return { label: `${diff} gün kaldı`, className: 'bg-amber-500/10 text-amber-300 border-amber-500/30', overdue: false }
  return { label: `${diff} gün kaldı`, className: 'bg-slate-800/60 text-slate-400 border-slate-700', overdue: false }
}
