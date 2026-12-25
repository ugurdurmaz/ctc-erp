// İş bazlı kâr (ana ekran kâr kutusundaki "Diğer İşler Kârı"). Yalnız gösterim içindir;
// P&L toplamlarını (ciro, SMM, gider, net) değiştirmez.
// Maliyet eşleşmesi:
// 1. Stoklu satış faturası → satırın stockTxId'si (kesin bağ).
// 2. Teknik servis → açıklamadaki fiş numarası (kesin bağ).
// 3. Diğer gider / hizmet alımı → açıklamada müşteri adı geçiyorsa aynı merkezin ±31 gün
//    içindeki satışı; birden çok satış varsa açıklaması en çok benzeyen, sonra en yakın tarihli.
// Her maliyet en fazla bir işe bağlanır; bağlanamayan maliyet hiçbir işe yazılmaz.

// Cariye yazılan servis fişinin alacak satırı. Geliri fişin kendisinden sayılır;
// bu satır ciroya eklenirse aynı iş iki kez sayılır (AUDIT C-28).
export function isServiceTicketDebt(description?: string | null): boolean {
  return Boolean(description?.startsWith('Teknik Servis Borcu:'))
}

export type JobSale = {
  id: string
  date: string
  companyId: string | null
  customerId: string
  description: string
  stockTxIds: string[]
  lineNames: string[]
}

export type JobTicket = { id: string; ticketNo: string }

export type JobCost = {
  id: string
  date: string
  companyId: string | null
  description: string
  amount: number
}

export type LinkedCost = { label: string; amount: number }

const LINK_WINDOW_DAYS = 31
const MIN_NAME_LENGTH = 4

const normalize = (text: string) =>
  text.toLocaleLowerCase('tr-TR').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const containsPhrase = (text: string, phrase: string) => ` ${text} `.includes(` ${phrase} `)

const dayDistance = (a: string, b: string) =>
  Math.abs(Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 86_400_000

// En uzun ad kazanır: "Aslan Kardeşler Otomotiv" gideri "aslan" müşterisine yazılmaz.
function findNamedCustomer(description: string, customers: { id: string; name: string }[]): string | null {
  let best: { id: string; length: number } | null = null
  for (const customer of customers) {
    const name = normalize(customer.name)
    if (name.length < MIN_NAME_LENGTH || !containsPhrase(description, name)) continue
    if (!best || name.length > best.length) best = { id: customer.id, length: name.length }
  }
  return best?.id ?? null
}

function sharedWordCount(description: string, sale: JobSale): number {
  const costWords = new Set(description.split(' '))
  const saleWords = new Set(normalize([sale.description, ...sale.lineNames].join(' ')).split(' '))
  return [...saleWords].filter(word => word.length > 2 && costWords.has(word)).length
}

function pickSale(cost: JobCost, sales: JobSale[], customers: { id: string; name: string }[]): JobSale | null {
  const description = normalize(cost.description)
  const customerId = findNamedCustomer(description, customers)
  if (!customerId) return null
  const candidates = sales
    .filter(s => s.customerId === customerId && s.companyId === cost.companyId && dayDistance(s.date, cost.date) <= LINK_WINDOW_DAYS)
    .map(sale => ({ sale, shared: sharedWordCount(description, sale), days: dayDistance(sale.date, cost.date) }))
    .sort((a, b) => b.shared - a.shared || a.days - b.days)
  return candidates[0]?.sale ?? null
}

export function linkJobCosts(input: {
  sales: JobSale[]
  tickets: JobTicket[]
  stockCosts: JobCost[]
  otherCosts: JobCost[]
  customers: { id: string; name: string }[]
}): Map<string, LinkedCost[]> {
  const linked = new Map<string, LinkedCost[]>()
  const add = (jobId: string, cost: JobCost) =>
    linked.set(jobId, [...(linked.get(jobId) ?? []), { label: cost.description, amount: cost.amount }])

  const saleByStockTx = new Map(input.sales.flatMap(s => s.stockTxIds.map(id => [id, s.id] as const)))
  const jobByTicketNo = new Map(input.tickets.map(t => [t.ticketNo, t.id]))
  const ticketJob = (description: string) => {
    const ticketNo = description.match(/SRV-\d+-\d+/)?.[0]
    return ticketNo ? { jobId: jobByTicketNo.get(ticketNo) } : null
  }

  for (const cost of input.stockCosts) {
    const jobId = saleByStockTx.get(cost.id) ?? ticketJob(cost.description)?.jobId
    if (jobId) add(jobId, cost)
  }
  for (const cost of input.otherCosts) {
    const ticket = ticketJob(cost.description)
    const jobId = ticket ? ticket.jobId : pickSale(cost, input.sales, input.customers)?.id
    if (jobId) add(jobId, cost)
  }
  return linked
}
