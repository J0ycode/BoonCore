import { ResponsiveTable, type Column } from '@boon/ui'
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
  const dim = (v: SizeRow) => (v.isActive === false ? 'text-ink/50' : '')
  const columns: Column<SizeRow>[] = [
    { id: 'size', header: 'Size', cell: (v) => <span className={dim(v)}>{v.label}{v.isActive === false && ' (inactive)'}</span> },
    { id: 'sku', header: 'SKU', cell: (v) => <span className="font-mono text-xs">{v.sku}</span> },
    { id: 'barcode', header: 'Barcode', cell: (v) => <span className="font-mono text-xs">{v.barcode ?? '—'}</span> },
    { id: 'mrp', header: 'MRP', numeric: true, cell: (v) => formatPaise(v.mrp) },
    { id: 'price', header: 'Price', numeric: true, cell: (v) => formatPaise(v.price) },
    { id: 'off', header: 'Discount', numeric: true, cell: (v) => offText(v) },
    { id: 'stock', header: 'Website qty', numeric: true, cell: (v) => <span className={v.stock === 0 ? 'text-critical' : ''}>{v.stock}</span> },
    ...(showLocations ? [{ id: 'locations', header: 'Stock by location', cell: (v: SizeRow) => <LocationStock row={v} /> }] : []),
  ]
  return (
    <ResponsiveTable
      label={caption}
      rows={rows}
      rowKey={(v) => v.id}
      columns={columns}
      card={{
        primary: (v) => `${v.label}${v.isActive === false ? ' (inactive)' : ''}`,
        secondary: (v) => (
          <>
            <span className="font-mono text-xs">{v.sku}{v.barcode ? ` · ${v.barcode}` : ''}</span>
            {showLocations && <LocationStock row={v} />}
          </>
        ),
        trailing: (v) => (
          <>
            <span className="font-medium">{formatPaise(v.price)}</span>
            <span className="text-[13px] text-muted">MRP {formatPaise(v.mrp)}{offText(v) !== '—' ? ` · ${offText(v)} off` : ''}</span>
            <span className={`text-[13px] ${v.stock === 0 ? 'text-critical' : 'text-muted'}`}>{v.stock} online</span>
          </>
        ),
      }}
    />
  )
}

const offText = (v: SizeRow) => {
  const off = discountPercent(v.price, v.mrp)
  return off > 0 ? `${off}%` : '—'
}

function LocationStock({ row: v }: { row: SizeRow }) {
  if (!v.inventory || !v.inventory.some((l) => l.quantity !== 0)) return <span className="text-xs text-ink/50">No stock</span>
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {v.inventory.filter((l) => l.quantity !== 0).map((l) => (
        <li key={l.location.id} className={l.location.active === false ? 'text-ink/50' : ''}>
          {l.location.name} <span className="font-medium tabular-nums">{l.quantity}</span>
          {l.location.active === false && ' (off)'}
        </li>
      ))}
    </ul>
  )
}
