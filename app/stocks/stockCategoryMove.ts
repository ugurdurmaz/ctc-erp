import { supabase } from '@/lib/supabase'
import { logActivity } from '@/lib/audit'
import { fetchAllRows } from '@/lib/fetch-all'
import { SUB_GROUP_PREFIX } from './stockSubGroups'

// Kategori ağacında bir düğümü (kategori / alt kategori / alt grup) içindeki ürünlerle birlikte taşır.
// Yol: [kategori] | [kategori, alt kategori] | [kategori, alt kategori, alt grup]; kök = [].
// Taşınan düğüm hedefin çocuğu olur, altındaki seviyeler onunla birlikte kayar
// (örn. alt kategori köke bırakılırsa ana kategori, alt grupları da alt kategori olur).
export type CategoryPath = string[]
const MAX_DEPTH = 3

type StockRow = { id: string; name: string; category: string | null; sub_category: string | null; sub_sub_category: string | null }
type DefRow = { id: string; name: string }
type StockUpdate = { ids: string[]; target: { category: string | null; sub_category: string | null; sub_sub_category: string | null } }

export type MovePlan = {
  source: CategoryPath
  target: CategoryPath
  stockUpdates: StockUpdate[]
  stockCount: number
  defRenames: { id: string; name: string }[]
  defDeletes: string[]
  oldStocks: StockRow[]
}

export const pathLabel = (p: CategoryPath) => (p.length ? p.join(' > ') : 'Ana kategori')

const sameStart = (path: (string | null)[], prefix: CategoryPath) => prefix.every((seg, i) => (path[i] || '').trim() === seg)

export function isValidDrop(source: CategoryPath, target: CategoryPath) {
  if (source.length === 0) return false
  if (sameStart(target, source) && target.length >= source.length) return false // kendi içine
  if (target.length === source.length - 1 && sameStart(source, target)) return false // zaten orada
  return true
}

export function remap(path: (string | null)[], source: CategoryPath, target: CategoryPath) {
  const next = [...target, source[source.length - 1], ...path.slice(source.length)]
  while (next.length > 0 && !next[next.length - 1]) next.pop()
  return next
}

function defToPath(name: string): (string | null)[] {
  if (name.startsWith(SUB_GROUP_PREFIX)) return name.slice(SUB_GROUP_PREFIX.length).split('::')
  if (name.startsWith('SUB::')) return name.slice(5).split('::')
  return [name]
}

function pathToDef(p: (string | null)[]) {
  if (p.length === 1) return p[0] as string
  if (p.length === 2) return `SUB::${p[0]}::${p[1]}`
  return `${SUB_GROUP_PREFIX}${p[0]}::${p[1]}::${p[2]}`
}

export async function planCategoryMove(whId: string, source: CategoryPath, target: CategoryPath): Promise<MovePlan> {
  if (!isValidDrop(source, target)) throw new Error('Bir kategori kendi içine veya bulunduğu yere taşınamaz.')

  const { data: stocks, error } = await fetchAllRows<StockRow>((from, to) => supabase.from('stocks')
    .select('id, name, category, sub_category, sub_sub_category').eq('warehouse_id', whId).eq('category', source[0]).order('id').range(from, to))
  if (error) throw error
  const { data: defs, error: defErr } = await supabase.from('stock_categories').select('id, name').eq('warehouse_id', whId)
  if (defErr) throw defErr

  const moving = stocks.filter(s => sameStart([s.category, s.sub_category, s.sub_sub_category], source))
  const groups = new Map<string, StockUpdate>()
  for (const s of moving) {
    const next = remap([s.category, s.sub_category, s.sub_sub_category], source, target)
    if (next.length > MAX_DEPTH) throw new Error(`"${s.name}" en fazla 3 seviyeyi aşar (${next.join(' > ')}). Önce alt grupları düzenleyin.`)
    const t = { category: next[0] ?? null, sub_category: next[1] ?? null, sub_sub_category: next[2] ?? null }
    const key = JSON.stringify(t)
    if (!groups.has(key)) groups.set(key, { ids: [], target: t })
    groups.get(key)!.ids.push(s.id)
  }

  const existing = new Set((defs || []).map((d: DefRow) => d.name))
  const defRenames: { id: string; name: string }[] = []
  const defDeletes: string[] = []
  for (const d of (defs || []) as DefRow[]) {
    const p = defToPath(d.name)
    if (!sameStart(p, source)) continue
    const next = remap(p, source, target)
    if (next.length > MAX_DEPTH) throw new Error(`"${pathLabel(next as string[])}" 3 seviyeyi aşar. Önce alt grupları düzenleyin.`)
    const newName = pathToDef(next)
    if (existing.has(newName)) defDeletes.push(d.id) // hedefte aynı tanım var → birleştir
    else { defRenames.push({ id: d.id, name: newName }); existing.add(newName) }
  }

  return { source, target, stockUpdates: [...groups.values()], stockCount: moving.length, defRenames, defDeletes, oldStocks: moving }
}

export async function applyCategoryMove(whId: string, plan: MovePlan) {
  for (const u of plan.stockUpdates) {
    const { error } = await supabase.from('stocks').update(u.target).in('id', u.ids)
    if (error) throw error
  }
  for (const r of plan.defRenames) {
    const { error } = await supabase.from('stock_categories').update({ name: r.name }).eq('id', r.id)
    if (error) throw error
  }
  if (plan.defDeletes.length) {
    const { error } = await supabase.from('stock_categories').delete().in('id', plan.defDeletes).eq('warehouse_id', whId)
    if (error) throw error
  }
  const moved = [...plan.target, plan.source[plan.source.length - 1]]
  await logActivity('stock_category', 'UPDATE', `Kategori taşındı: ${pathLabel(plan.source)} → ${pathLabel(moved)} (${plan.stockCount} ürün)`, null, 0, '',
    { path: plan.source, stocks: plan.oldStocks }, { path: moved, defRenames: plan.defRenames, defDeletes: plan.defDeletes }, null)
}
