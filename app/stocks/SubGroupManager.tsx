'use client'

import { useState } from 'react'
import toast from 'react-hot-toast'
import { Check, Edit3, Plus, Trash2, X } from 'lucide-react'
import { createSubGroup, deleteSubGroup, renameSubGroup, SUB_GROUP_LABEL, type SubGroupOption } from './stockSubGroups'

type Props = {
  whId: string
  category: string
  sub: string
  groups: SubGroupOption[]
  onChanged: () => void
  requestConfirm: (title: string, message: string, onConfirm: () => Promise<void>) => void
}

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err))

export default function SubGroupManager({ whId, category, sub, groups, onChanged, requestConfirm }: Props) {
  const [newName, setNewName] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [editName, setEditName] = useState('')

  const exists = (name: string, except?: string) =>
    groups.some(g => g.name !== except && g.name.toLocaleLowerCase('tr-TR') === name.toLocaleLowerCase('tr-TR'))

  async function handleCreate() {
    const name = newName.trim()
    if (!name) return
    if (exists(name)) return void toast.error(`Bu ${SUB_GROUP_LABEL.toLocaleLowerCase('tr-TR')} zaten mevcut.`)
    try {
      await createSubGroup(whId, category, sub, name)
      toast.success(`"${name}" alt grubu eklendi.`)
      setNewName('')
      onChanged()
    } catch (err) {
      console.error(err)
      toast.error('Alt grup eklenemedi: ' + errMsg(err))
    }
  }

  async function handleRename(group: SubGroupOption) {
    const name = editName.trim()
    if (!name || name === group.name) return setEditing(null)
    if (exists(name, group.name)) return void toast.error('Bu isimde bir alt grup zaten var.')
    try {
      await renameSubGroup(whId, category, sub, group.name, name, group.id)
      toast.success('Alt grup güncellendi.')
      setEditing(null)
      onChanged()
    } catch (err) {
      console.error(err)
      toast.error('Güncelleme başarısız: ' + errMsg(err))
    }
  }

  function handleDelete(group: SubGroupOption) {
    const extra = group.count > 0 ? ` Bu alt gruba ait ${group.count} ürünün alt grubu kaldırılacak (ürünler "${sub}" altında kalır).` : ''
    requestConfirm('Alt Grubu Sil', `"${group.name}" alt grubunu silmek istediğinize emin misiniz?${extra}`, async () => {
      try {
        await deleteSubGroup(whId, category, sub, group.name, group.id)
        toast.success('Alt grup silindi.')
        onChanged()
      } catch (err) {
        console.error(err)
        toast.error('Silme başarısız: ' + errMsg(err))
      }
    })
  }

  return (
    <div className="ml-5 mt-1 mb-1 pl-2 border-l border-slate-800 space-y-1">
      {groups.map(group => (
        <div key={group.name} className="flex items-center justify-between rounded px-2 py-1 text-[11px] bg-[#070b14] group/ssg">
          {editing === group.name ? (
            <div className="flex items-center gap-1.5 flex-1">
              <input
                autoFocus
                value={editName}
                onChange={e => setEditName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') void handleRename(group)
                  if (e.key === 'Escape') setEditing(null)
                }}
                className="flex-1 bg-[#050811] border border-sky-500 rounded px-2 py-0.5 text-[11px] text-white focus:outline-none"
              />
              <button type="button" onClick={() => void handleRename(group)} className="p-0.5 rounded bg-sky-600 hover:bg-sky-500 text-white" title="Kaydet"><Check size={11} /></button>
              <button type="button" onClick={() => setEditing(null)} className="p-0.5 rounded bg-slate-700 hover:bg-slate-600 text-slate-300" title="İptal"><X size={11} /></button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <span className="w-1 h-1 rounded-full bg-sky-400" />
                <span className="text-slate-400 truncate">{group.name}</span>
                <span className="text-[9px] text-slate-500 font-mono">{group.count} ürün</span>
              </div>
              <div className="flex items-center gap-0.5 shrink-0 opacity-60 group-hover/ssg:opacity-100">
                <button type="button" onClick={() => { setEditing(group.name); setEditName(group.name) }} className="p-0.5 text-slate-400 hover:text-sky-300 rounded" title="Alt Grubu Düzenle"><Edit3 size={11} /></button>
                <button type="button" onClick={() => handleDelete(group)} className="p-0.5 text-slate-400 hover:text-rose-400 rounded" title="Alt Grubu Sil"><Trash2 size={11} /></button>
              </div>
            </>
          )}
        </div>
      ))}
      <form onSubmit={e => { e.preventDefault(); void handleCreate() }} className="flex gap-1.5">
        <input
          value={newName}
          onChange={e => setNewName(e.target.value)}
          placeholder={`${sub} için yeni alt grup...`}
          className="flex-1 bg-[#080d19] border border-slate-800 rounded px-2 py-1 text-[11px] text-white placeholder-slate-600 focus:outline-none focus:border-sky-500"
        />
        <button type="submit" disabled={!newName.trim()} className="bg-sky-700/70 hover:bg-sky-600 disabled:opacity-40 text-white px-2 py-1 rounded text-[11px] flex items-center gap-1 shrink-0">
          <Plus size={11} /> Alt Grup
        </button>
      </form>
    </div>
  )
}
