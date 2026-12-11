import { supabase } from '@/lib/supabase'
import { logActivity } from '@/lib/audit'

// 3. seviye kategori ("Alt Grup"): category > sub_category > sub_sub_category.
// Tanımlar stock_categories'te 'SUB2::<kategori>::<alt kategori>::<alt grup>' adıyla tutulur.
export const SUB_GROUP_PREFIX = 'SUB2::'
export const SUB_GROUP_LABEL = 'Alt Grup'

export type SubGroupDef = { id: string; category: string; sub: string; name: string }
export type SubGroupOption = { name: string; count: number; id?: string }

type StockLike = { warehouse_id: string; category?: string | null; sub_category?: string | null; sub_sub_category?: string | null }

const norm = (s?: string | null) => (s || '').trim().toLocaleLowerCase('tr-TR')

export const subGroupDbName = (cat: string, sub: string, name: string) => `${SUB_GROUP_PREFIX}${cat}::${sub}::${name}`

export function parseSubGroup(row: { id: string; name: string }): SubGroupDef | null {
  if (!row.name?.startsWith(SUB_GROUP_PREFIX)) return null
  const parts = row.name.slice(SUB_GROUP_PREFIX.length).split('::')
  if (parts.length < 3) return null
  return { id: row.id, category: parts[0], sub: parts[1], name: parts.slice(2).join('::') }
}

// Tanımlı alt gruplar + depodaki ürünlerde fiilen kullanılanlar (ürün sayısıyla).
export function getSubGroupOptions(defs: SubGroupDef[], stocks: StockLike[], whId: string | null, cat: string, sub: string): SubGroupOption[] {
  if (!cat || !sub) return []
  const map = new Map<string, SubGroupOption>()
  defs.filter(d => norm(d.category) === norm(cat) && norm(d.sub) === norm(sub))
    .forEach(d => map.set(d.name, { name: d.name, count: 0, id: d.id }))
  stocks.filter(s => s.warehouse_id === whId && norm(s.category) === norm(cat) && norm(s.sub_category) === norm(sub) && s.sub_sub_category?.trim())
    .forEach(s => {
      const name = s.sub_sub_category!.trim()
      const existing = map.get(name)
      if (existing) existing.count += 1
      else map.set(name, { name, count: 1 })
    })
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'tr-TR'))
}

export async function createSubGroup(whId: string, cat: string, sub: string, name: string) {
  const { data, error } = await supabase.from('stock_categories').insert([{ name: subGroupDbName(cat, sub, name), warehouse_id: whId }]).select().single()
  if (error) throw error
  await logActivity('stock_category', 'INSERT', `Yeni alt grup eklendi: ${cat} > ${sub} > ${name}`, data.id, 0, '', null, data, null)
}

export async function renameSubGroup(whId: string, cat: string, sub: string, oldName: string, newName: string, id?: string) {
  const dbName = subGroupDbName(cat, sub, newName)
  const { error } = id
    ? await supabase.from('stock_categories').update({ name: dbName }).eq('id', id)
    : await supabase.from('stock_categories').insert([{ name: dbName, warehouse_id: whId }])
  if (error) throw error
  const { error: stockErr } = await supabase.from('stocks').update({ sub_sub_category: newName })
    .eq('warehouse_id', whId).eq('category', cat).eq('sub_category', sub).eq('sub_sub_category', oldName)
  if (stockErr) throw stockErr
  await logActivity('stock_category', 'UPDATE', `Alt grup güncellendi: ${cat} > ${sub} > ${newName}`, id || null, 0, '', { name: oldName }, { name: newName }, null)
}

export async function deleteSubGroup(whId: string, cat: string, sub: string, name: string, id?: string) {
  const { error: stockErr } = await supabase.from('stocks').update({ sub_sub_category: null })
    .eq('warehouse_id', whId).eq('category', cat).eq('sub_category', sub).eq('sub_sub_category', name)
  if (stockErr) throw stockErr
  const { error } = await supabase.from('stock_categories').delete().eq('name', subGroupDbName(cat, sub, name)).eq('warehouse_id', whId)
  if (error) throw error
  if (id) await supabase.from('stock_categories').delete().eq('id', id)
  await logActivity('stock_category', 'DELETE', `Alt grup silindi: ${cat} > ${sub} > ${name}`, id || null, 0, '', { name }, null, null)
}

// Üst seviye yeniden adlandırılınca alt grup tanımlarının önekleri de güncellenir.
export async function renameParentOfSubGroups(defs: SubGroupDef[], match: { category: string; sub?: string }, next: { category: string; sub?: string }) {
  const affected = defs.filter(d => d.category === match.category && (match.sub === undefined || d.sub === match.sub))
  for (const d of affected) {
    const { error } = await supabase.from('stock_categories')
      .update({ name: subGroupDbName(next.category, next.sub ?? d.sub, d.name) }).eq('id', d.id)
    if (error) throw error
  }
}

// Üst seviye silinince alt grup tanımları da silinir (ürünlerdeki değer çağıran tarafça temizlenir).
export async function deleteSubGroupsOf(defs: SubGroupDef[], category: string, sub?: string) {
  const ids = defs.filter(d => d.category === category && (sub === undefined || d.sub === sub)).map(d => d.id)
  if (ids.length === 0) return
  const { error } = await supabase.from('stock_categories').delete().in('id', ids)
  if (error) throw error
}
