import { useRef, useState, type DragEvent } from 'react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { logActivity } from '@/lib/audit'
import { applyCategoryMove, isValidDrop, pathLabel, planCategoryMove, type CategoryPath } from './stockCategoryMove'

export const UNCATEGORIZED_LABEL = 'Kategorisiz'
const OTHER_SUB_LABEL = 'Diğer / Genel'
const DRAG_MIME = 'application/x-ctc-stock-ids'
const NODE_MIME = 'application/x-ctc-stock-category'
export const ROOT_KEY = '__ROOT__'
const AUTO_OPEN_DELAY_MS = 600

type MovableStock = { id: string; name: string; category?: string | null; sub_category?: string | null; sub_sub_category?: string | null }

type Options = {
  stocks: MovableStock[]
  selectedIds: string[]
  warehouseId: string | null
  isCategoryOpen: (catName: string) => boolean
  openCategory: (catName: string) => void
  requestConfirm: (title: string, message: string, onConfirm: () => Promise<void>) => void
  onMoved: () => void
  onNodeMoved?: (source: CategoryPath, target: CategoryPath) => void
}

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err))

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

type DropSpec = {
  key: string
  productTarget: [string, string | null, string | null] | null
  nodeTarget: CategoryPath | null
  autoOpenCat?: string
}

export function useStockCategoryDnd({ stocks, selectedIds, warehouseId, isCategoryOpen, openCategory, requestConfirm, onMoved, onNodeMoved }: Options) {
  const [draggingIds, setDraggingIds] = useState<string[]>([])
  const [draggingNode, setDraggingNode] = useState<CategoryPath | null>(null)
  const [overKey, setOverKey] = useState<string | null>(null)
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearTimer = () => {
    if (openTimer.current) clearTimeout(openTimer.current)
    openTimer.current = null
  }

  const resetDrag = () => {
    setDraggingIds([])
    setDraggingNode(null)
    setOverKey(null)
    clearTimer()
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
    onDragEnd: resetDrag,
  })

  // Kategori / alt kategori / alt grup başlığı: içindeki ürünlerle birlikte sürüklenir.
  const nodeDragProps = (path: CategoryPath) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.stopPropagation()
      e.dataTransfer.setData(NODE_MIME, JSON.stringify(path))
      e.dataTransfer.effectAllowed = 'move'
      setDraggingNode(path)
    },
    onDragEnd: resetDrag,
  })

  // Bu hedef sürüklenen şeyi kabul etmiyorsa olay üst hedefe kabarır (iç içe hedeflerde en içteki uygun olan kazanır).
  const accepts = (e: DragEvent, spec: DropSpec) => {
    const types = e.dataTransfer.types
    if (types.includes(DRAG_MIME)) return !!spec.productTarget
    if (types.includes(NODE_MIME)) return !!spec.nodeTarget && !!draggingNode && isValidDrop(draggingNode, spec.nodeTarget)
    return false
  }

  const dropProps = (spec: DropSpec) => ({
    onDragOver: (e: DragEvent) => {
      if (!accepts(e, spec)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      if (overKey === spec.key) return
      setOverKey(spec.key)
      clearTimer()
      // Kapalı kategori başlığında bekletince açılır, alt seviyelere bırakılabilir.
      const cat = spec.autoOpenCat
      if (cat && !isCategoryOpen(cat)) openTimer.current = setTimeout(() => openCategory(cat), AUTO_OPEN_DELAY_MS)
    },
    onDragLeave: (e: DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
      if (overKey === spec.key) setOverKey(null)
      clearTimer()
    },
    onDrop: (e: DragEvent) => {
      if (!accepts(e, spec)) return
      e.preventDefault()
      e.stopPropagation()
      const rawIds = e.dataTransfer.getData(DRAG_MIME)
      const rawNode = e.dataTransfer.getData(NODE_MIME)
      resetDrag()
      if (rawIds && spec.productTarget) void moveStocks(JSON.parse(rawIds) as string[], ...spec.productTarget)
      else if (rawNode && spec.nodeTarget) void moveNode(JSON.parse(rawNode) as CategoryPath, spec.nodeTarget)
    },
  })

  // Kategori / alt kategori / alt grup bloğu: ürün bırakılır; kategori bloğuna başlık da bırakılır.
  const targetDragProps = (catName: string, subName: string | null, groupName: string | null = null) => dropProps({
    key: targetKey(catName, subName, groupName),
    productTarget: [catName, subName, groupName],
    nodeTarget: subName === null && catName !== UNCATEGORIZED_LABEL ? [catName] : null,
    autoOpenCat: subName === null ? catName : undefined,
  })

  // Alt kategori / alt grup başlığı: sürüklenen başlık bunun altına girer.
  const headerDropProps = (catName: string, subName: string, groupName: string | null = null) => dropProps({
    key: targetKey(catName, subName, groupName),
    productTarget: null,
    nodeTarget: groupName ? [catName, subName, groupName] : [catName, subName],
  })

  const rootDropProps = () => dropProps({ key: ROOT_KEY, productTarget: null, nodeTarget: [] })

  async function moveNode(source: CategoryPath, target: CategoryPath) {
    if (!warehouseId) return
    try {
      const plan = await planCategoryMove(warehouseId, source, target)
      const name = source[source.length - 1]
      const moved = pathLabel([...target, name])
      requestConfirm('Kategoriyi Taşı',
        `"${pathLabel(source)}" ve içindeki ${plan.stockCount} ürün taşınacak. Yeni konum: ${moved}. ` +
        (target.length === 0 ? 'Ana kategori olacak; altındaki seviyeler bir üst seviyeye çıkar.' : 'Altındaki seviyeler de birlikte taşınır.') +
        ' Aynı adlı hedef varsa içerikler birleşir.',
        async () => {
          try {
            await applyCategoryMove(warehouseId, plan)
            onNodeMoved?.(source, target)
            toast.success(`${name} → ${moved}`)
          } catch (err) {
            console.error('Kategori taşıma hatası:', err)
            toast.error('Kategori taşınamadı (kısmen uygulanmış olabilir, listeyi kontrol edin): ' + errMsg(err))
          }
          onMoved()
        })
    } catch (err) {
      console.error('Kategori taşıma planı hatası:', err)
      toast.error(errMsg(err))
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

  return { draggingIds, draggingNode, overKey, itemDragProps, nodeDragProps, targetDragProps, headerDropProps, rootDropProps }
}
