import { formatPaise } from '../../lib/format.ts'
import { discountPercent } from '../../lib/pipeline.ts'

export type SizeRow = {
  id: number
  sku: string
  label: string
  barcode: string | null
  mrp: number
  price: number
  /** Pooled website stock. */
  stock: number
  isActive?: boolean
  inventory?: { quantity: number; location: { id: number; name: string; active?: boolean } }[]
}

/** Read-only sizes as the store system owns them: SKU, barcode, MRP, price, discount, website stock and stock per location. */
export function SizesTable({ rows, caption }: { rows: SizeRow[]; caption: string }) {
  if (rows.length === 0) return <p className="px-4 py-4 text-sm text-ink/60">No active sizes.</p>
  const showLocations = rows.some((r) => r.inventory !== undefined)
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-line bg-mist/70 text-xs font-semibold text-ink/70">
          <tr>
            <th scope="col" className="px-3 py-2">Size</th>
            <th scope="col" className="px-3 py-2">SKU</th>
            <th scope="col" className="px-3 py-2">Barcode</th>
            <th scope="col" className="px-3 py-2 text-right">MRP</th>
            <th scope="col" className="px-3 py-2 text-right">Price</th>
            <th scope="col" className="px-3 py-2 text-right">Discount</th>
            <th scope="col" className="px-3 py-2 text-right">Website qty</th>
            {showLocations && <th scope="col" className="px-3 py-2">Stock by location</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((v) => {
            const off = discountPercent(v.price, v.mrp)
            return (
              <tr key={v.id} className={`border-b border-ink/5 last:border-0 ${v.isActive === false ? 'text-ink/50' : ''}`}>
                <td className="px-3 py-2">{v.label}{v.isActive === false && ' (inactive)'}</td>
                <td className="px-3 py-2 font-mono text-xs">{v.sku}</td>
                <td className="px-3 py-2 font-mono text-xs">{v.barcode ?? '—'}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatPaise(v.mrp)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatPaise(v.price)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{off > 0 ? `${off}%` : '—'}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${v.stock === 0 ? 'text-critical' : ''}`}>{v.stock}</td>
                {showLocations && (
                  <td className="px-3 py-2 text-xs">
                    {v.inventory && v.inventory.some((l) => l.quantity !== 0) ? (
                      <ul className="flex flex-wrap gap-x-3 gap-y-1">
                        {v.inventory.filter((l) => l.quantity !== 0).map((l) => (
                          <li key={l.location.id} className={l.location.active === false ? 'text-ink/50' : ''}>
                            {l.location.name} <span className="font-medium tabular-nums">{l.quantity}</span>
                            {l.location.active === false && ' (off)'}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-ink/50">No stock</span>
                    )}
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
