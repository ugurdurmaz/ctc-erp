import { useRef, useState, type DragEvent } from 'react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { logActivity } from '@/lib/audit'

export const UNCATEGORIZED_LABEL = 'Kategorisiz'
const OTHER_SUB_LABEL = 'Diğer / Genel'
const DRAG_MIME = 'application/x-ctc-stock-ids'
const AUTO_OPEN_DELAY_MS = 600

type MovableStock = { id: string; name: string; category?: string | null; sub_category?: string | null; sub_sub_category?: string | null }

type Options = {
  stocks: MovableStock[]
  selectedIds: string[]
  isCategoryOpen: (catName: string) => boolean
  openCategory: (catName: string) => void
  onMoved: () => void
}

// Liste başlıklarındaki adı DB değerine çevirir: "Kategorisiz" → null, "Diğer / Genel" / boş → alt kategori yok.
// Kategori veya alt kategoriye bırakılan ürünün alt grubu (3. seviye) temizlenir.
function toDbTarget(catName: string, subName: string | null, groupName: string | null) {
  const category = catName === UNCATEGORIZED_LABEL ? null : catName
  const sub = category && subName && subName !== OTHER_SUB_LABEL ? subName : null
  return { category, sub_category: sub, sub_sub_category: sub && groupName ? groupName : null }
}

export function targetKey(catName: string, subName: string | null, groupName: string | null = null) {
  return `${catName}__${subName ?? ''}__${groupName ?? ''}`
}

export function useStockCategoryDnd({ stocks, selectedIds, isCategoryOpen, openCategory, onMoved }: Options) {
  const [draggingIds, setDraggingIds] = useState<string[]>([])
  const [overKey, setOverKey] = useState<string | null>(null)
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearTimer = () => {
    if (openTimer.current) clearTimeout(openTimer.current)
    openTimer.current = null
  }

  const itemDragProps = (stockId: string) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      // Seçili ürünlerden biri sürüklenirse tüm seçim birlikte taşınır.
      const ids = selectedIds.includes(stockId) ? selectedIds : [stockId]
      e.dataTransfer.setData(DRAG_MIME, JSON.stringify(ids))
      e.dataTransfer.effectAllowed = 'move'
      setDraggingIds(ids)
    },
    onDragEnd: () => {
      setDraggingIds([])
      setOverKey(null)
      clearTimer()
    },
  })

  const targetDragProps = (catName: string, subName: string | null, groupName: string | null = null) => {
    const key = targetKey(catName, subName, groupName)
    return {
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes(DRAG_MIME)) return
        e.preventDefault()
        // İç içe hedeflerde (kategori bloğu > alt kategori bloğu) en içteki kazanır.
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'move'
        if (overKey !== key) {
          setOverKey(key)
          clearTimer()
          // Kapalı kategori başlığında bekletince açılır, alt kategorilere bırakılabilir.
          if (subName === null && !isCategoryOpen(catName)) {
            openTimer.current = setTimeout(() => openCategory(catName), AUTO_OPEN_DELAY_MS)
          }
        }
      },
      onDragLeave: (e: DragEvent) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        if (overKey === key) setOverKey(null)
        clearTimer()
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault()
        e.stopPropagation()
        clearTimer()
        setOverKey(null)
        const raw = e.dataTransfer.getData(DRAG_MIME)
        setDraggingIds([])
        if (raw) void moveStocks(JSON.parse(raw) as string[], catName, subName, groupName)
      },
    }
  }

  async function moveStocks(ids: string[], catName: string, subName: string | null, groupName: string | null) {
    const target = toDbTarget(catName, subName, groupName)
    const moving = stocks.filter(s => ids.includes(s.id) &&
      ((s.category || null) !== target.category || (s.sub_category || null) !== target.sub_category ||
        (s.sub_sub_category || null) !== target.sub_sub_category))
    if (moving.length === 0) return

    const label = target.category
      ? [target.category, target.sub_category, target.sub_sub_category].filter(Boolean).join(' > ')
      : UNCATEGORIZED_LABEL
    const { error } = await supabase.from('stocks').update(target).in('id', moving.map(s => s.id))
    if (error) {
      console.error('Kategori taşıma hatası:', error)
      toast.error('Ürünler taşınamadı: ' + error.message)
      return
    }
    const desc = moving.length === 1
      ? `Ürün kategorisi taşındı: ${moving[0].name} → ${label}`
      : `${moving.length} ürün kategorisi taşındı → ${label}`
    const oldData = moving.map(s => ({ id: s.id, name: s.name, category: s.category ?? null, sub_category: s.sub_category ?? null, sub_sub_category: s.sub_sub_category ?? null }))
    await logActivity('stock', 'UPDATE', desc, moving.length === 1 ? moving[0].id : null, 0, '', oldData, target, null)
    toast.success(moving.length === 1 ? `${moving[0].name} → ${label}` : `${moving.length} ürün → ${label}`)
    onMoved()
  }

  return { draggingIds, overKey, itemDragProps, targetDragProps }
}
