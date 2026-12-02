'use client'

import { normalizeBarcode, validateBarcode } from '@/lib/barcode'

type Props = { value: string; onChange: (value: string) => void }

export default function BarcodeField({ value, onChange }: Props) {
  const clean = normalizeBarcode(value)
  const error = validateBarcode(clean)

  return (
    <div className="col-span-2">
      <label className="block text-slate-400 mb-1">
        Barkod <span className="text-slate-500 font-normal">(EAN-13 / UPC-12 / EAN-8, boş bırakılabilir)</span>
      </label>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        // El okuyucu okuttuktan sonra Enter gönderir; formu erkenden kaydetmesin.
        onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
        placeholder="Okutun veya yazın"
        className={`w-full bg-[#070b14] border rounded px-2.5 py-2 text-white font-mono focus:outline-none transition-colors ${
          error ? 'border-rose-500/70 focus:border-rose-500' : 'border-slate-700 focus:border-indigo-500'
        }`}
      />
      {error && <p className="text-[10px] text-rose-400 mt-1">{error}</p>}
      {!error && clean && <p className="text-[10px] text-emerald-400 mt-1">Geçerli barkod ({clean.length} hane)</p>}
    </div>
  )
}
