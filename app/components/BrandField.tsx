'use client'

import { useState } from 'react'

type Props = {
  value: string
  onChange: (value: string) => void
  brands: string[]
  className?: string
}

// Daha önce girilmiş markalar listeden seçilir; listede yoksa "+ Yeni Yaz" ile serbest girilir.
export default function BrandField({ value, onChange, brands, className = '' }: Props) {
  const [isCustom, setIsCustom] = useState(false)
  const showInput = isCustom || brands.length === 0
  const inputClass = 'w-full bg-[#070b14] border border-slate-700 rounded px-2.5 py-2 text-white focus:outline-none focus:border-indigo-500 transition-colors text-xs'

  return (
    <div className={className}>
      <div className="flex items-center justify-between mb-1">
        <label className="text-slate-400">Marka</label>
        {brands.length > 0 && (
          <button
            type="button"
            onClick={() => setIsCustom(!isCustom)}
            className="text-[9px] text-indigo-400 hover:text-indigo-300 transition-colors cursor-pointer underline"
          >
            {isCustom ? 'Listeden Seç' : '+ Yeni Yaz'}
          </button>
        )}
      </div>
      {showInput ? (
        <input
          type="text"
          placeholder="Marka yazın"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={inputClass}
        />
      ) : (
        <select
          value={value}
          onChange={(e) => {
            if (e.target.value === '__NEW__') { setIsCustom(true); onChange('') }
            else onChange(e.target.value)
          }}
          className={`${inputClass} cursor-pointer`}
        >
          <option value="">Seçiniz</option>
          {brands.map(b => <option key={b} value={b}>{b}</option>)}
          {value && !brands.includes(value) && <option value={value}>{value}</option>}
          <option value="__NEW__" className="text-indigo-400 font-semibold">✍️ + Yeni Marka</option>
        </select>
      )}
    </div>
  )
}
