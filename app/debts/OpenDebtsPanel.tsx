'use client'

import Link from 'next/link'
import { ArrowUpRight, Info, Scale } from 'lucide-react'
import { formatMoney } from '@/lib/utils'
import { CARD_DUE_OFFSET_DAYS, type OpenDebt } from '@/lib/debt-schedule'
import { OPEN_KIND_STYLES } from './debt-ui'

interface Props {
  openDebts: OpenDebt[]
  companyName: (id: string | null) => string | null
}

export default function OpenDebtsPanel({ openDebts, companyName }: Props) {
  const total = openDebts.reduce((acc, d) => acc + d.amountTRY, 0)
  return (
    <div className="space-y-4">
      <div className="bg-[#0d1322] border border-slate-800/80 rounded-2xl p-4">
        <div className="flex items-start justify-between mb-1">
          <div>
            <h2 className="text-xs font-black text-white tracking-wider uppercase flex items-center gap-2"><Scale size={14} className="text-sky-400" /> Vadesiz Borçlar</h2>
            <p className="text-[10px] text-slate-500">Belirli bir ödeme günü olmayan açık bakiyeler</p>
          </div>
          <span className="text-sm font-black font-mono text-sky-300">{formatMoney(total).formatted}</span>
        </div>
        {openDebts.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">Açık tedarikçi veya KMH borcu yok.</p>
        ) : (
          <ul className="mt-3 space-y-1.5">
            {openDebts.map(d => {
              const style = OPEN_KIND_STYLES[d.kind]
              const Icon = style.icon
              const comp = companyName(d.companyId)
              return (
                <li key={d.id}>
                  <Link href={d.href} className="group flex items-center gap-2.5 rounded-xl border border-slate-800 hover:border-slate-700 bg-[#0a0f1d] px-2.5 py-2 transition-colors">
                    <div className={`p-1.5 rounded-lg border ${style.bg} ${style.text}`}><Icon size={14} /></div>
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-bold text-slate-100 truncate">{d.title}</div>
                      <div className="text-[10px] text-slate-500 truncate">{d.subtitle}{comp ? ` · ${comp}` : ''}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-black font-mono text-white">{formatMoney(d.amount, d.currency).formatted}</div>
                      {d.currency !== 'TRY' && <div className="text-[10px] text-slate-500 font-mono">≈ {formatMoney(d.amountTRY).formatted}</div>}
                    </div>
                    <ArrowUpRight size={13} className="text-slate-600 group-hover:text-indigo-300" />
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <div className="bg-[#0a0f1d] border border-slate-800/60 rounded-2xl p-4 text-[11px] text-slate-400 space-y-2">
        <h3 className="flex items-center gap-1.5 text-[10px] font-black text-slate-300 uppercase tracking-wider"><Info size={12} /> Nasıl hesaplanır?</h3>
        <p><b className="text-indigo-300">Kredi taksitleri</b> ödeme planındaki ödenmemiş taksitlerdir.</p>
        <p><b className="text-fuchsia-300">Kredi kartı</b> kalemi kartın güncel toplam borcudur (taksitli harcamalar dahil); ERP taksit bilgisini tutmadığı için ekstre tutarını bankadan teyit edin. Son ödeme günü kartta tanımlı son ödeme gününden alınır; tanımlı değilse hesap kesiminden {CARD_DUE_OFFSET_DAYS} gün sonra varsayılır; kesimden sonra ödeme kaydı varsa bir sonraki döneme kayar.</p>
        <p><b className="text-amber-300">Sabit giderler</b> Genel Giderler&apos;deki şablonlardan gelir; o ay ödenmiş olanlar listelenmez. Tutarı 0 olan şablonlar &quot;Faturaya göre&quot; görünür ve toplama katılmaz.</p>
        <p>Döviz tutarları güncel kurla TL&apos;ye çevrilir.</p>
      </div>
    </div>
  )
}
