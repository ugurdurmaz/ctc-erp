'use client'

import { formatMoney } from '@/lib/utils'

type Props = {
  value: string
  onChange: (value: string) => void
  usdRate: number
  className?: string
}

// Mağaza satış fiyatı yalnız TRY olarak saklanır; USD karşılığı her açılışta güncel kurla hesaplanır.
export default function RetailPriceField({ value, onChange, usdRate, className = '' }: Props) {
  const tryPrice = parseFloat(value)
  const hasPrice = !isNaN(tryPrice) && tryPrice > 0
  const usdPrice = hasPrice && usdRate > 0 ? tryPrice / usdRate : 0

  return (
    <div className={className}>
      <label className="block text-slate-400 mb-1" title="USD karşılığı güncel kurdan hesaplanır">
        Mağaza Satış Fiyatı <span className="text-slate-500 font-normal">(KDV dahil · 1$ = {formatMoney(usdRate, 'TRY').formatted})</span>
      </label>
      <div className="flex gap-2">
        <div className="flex-1 relative">
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 text-xs">₺</span>
          <input
            type="number"
            step="0.01"
            min="0"
            inputMode="decimal"
            placeholder="0,00"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="w-full bg-[#070b14] border border-slate-700 rounded pl-6 pr-2.5 py-2 text-white font-mono focus:outline-none focus:border-indigo-500 transition-colors"
          />
        </div>
        <div className="flex-1 relative" title="Güncel kurla otomatik hesaplanır">
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 text-xs">$</span>
          <input
            type="text"
            readOnly
            tabIndex={-1}
            value={hasPrice ? usdPrice.toFixed(2) : ''}
            placeholder="0.00"
            className="w-full bg-[#0a0f1d] border border-slate-800 rounded pl-6 pr-2.5 py-2 text-emerald-300 font-mono cursor-default focus:outline-none"
          />
        </div>
      </div>
    </div>
  )
}
