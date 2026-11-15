import { Icon } from '@boon/ui'
import { lineAmount, MAX_QTY, overStock, type BillLine } from '../../lib/bill.ts'
import { formatPaise } from '../../lib/format.ts'

const stepClass = 'inline-flex size-11 items-center justify-center rounded-lg border border-line-strong bg-white text-lg font-semibold hover:border-night disabled:opacity-40'

/**
 * The bill lines. The selected line (↑↓ or tap) is what + − Del F4 F5 F6 act on. Rows are keyed by variant id,
 * which is stable because each variant has one line.
 */
export function BillGrid({
  lines,
  selected,
  onSelect,
  onQty,
  onRemove,
  onEdit,
}: {
  lines: BillLine[]
  selected: number
  onSelect: (index: number) => void
  onQty: (index: number, qty: number) => void
  onRemove: (index: number) => void
  onEdit: (index: number) => void
}) {
  if (lines.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center rounded-xl border-2 border-dashed border-line p-8 text-center text-ink/60">
        <Icon name="till" className="size-10" />
        <p className="mt-2 text-base font-medium text-ink">The bill is empty</p>
        <p className="text-sm">Scan a barcode, search above or tap a quick item.</p>
      </div>
    )
  }
  return (
    <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-line bg-white">
      <table className="w-full text-sm">
        <caption className="sr-only">Bill lines. Use the arrow keys to select a line.</caption>
        <thead className="sticky top-0 z-10 bg-mist text-left text-xs font-semibold tracking-wide text-ink/70 uppercase">
          <tr>
            <th scope="col" className="w-8 px-2 py-2 text-right">#</th>
            <th scope="col" className="px-2 py-2">Code</th>
            <th scope="col" className="px-2 py-2">Item</th>
            <th scope="col" className="px-2 py-2">Size</th>
            <th scope="col" className="px-2 py-2 text-right">MRP</th>
            <th scope="col" className="px-2 py-2 text-center">Qty</th>
            <th scope="col" className="px-2 py-2 text-right">Price</th>
            <th scope="col" className="px-2 py-2 text-right">Disc</th>
            <th scope="col" className="px-2 py-2 text-right">Amount</th>
            <th scope="col" className="px-2 py-2"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => {
            const isSelected = i === selected
            return (
              <tr
                key={l.variantId}
                aria-current={isSelected ? 'true' : undefined}
                onClick={() => onSelect(i)}
                className={`border-t border-line align-middle ${isSelected ? 'bg-indigo-50 outline-2 -outline-offset-2 outline-indigo' : ''}`}
              >
                <td className="px-2 py-1.5 text-right tabular-nums text-ink/60">{i + 1}</td>
                <td className="px-2 py-1.5 font-mono text-xs">{l.sku}</td>
                <td className="px-2 py-1.5">
                  <span className="font-medium">{l.productName}</span>
                  {overStock(l) && (
                    <span className="block text-xs font-semibold text-warning">
                      Only {l.stock} in stock here
                    </span>
                  )}
                  {l.note && <span className="block text-xs text-ink/60">Note: {l.note}</span>}
                </td>
                <td className="px-2 py-1.5">{l.label}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-ink/60">{formatPaise(l.mrp)}</td>
                <td className="px-2 py-1.5">
                  <div className="flex items-center justify-center gap-1">
                    <button type="button" className={stepClass} aria-label={`One less ${l.productName}`} onClick={(e) => { e.stopPropagation(); onQty(i, l.qty - 1) }}>
                      −
                    </button>
                    <span className="w-8 text-center text-base font-semibold tabular-nums">{l.qty}</span>
                    <button
                      type="button"
                      className={stepClass}
                      aria-label={`One more ${l.productName}`}
                      disabled={l.qty >= MAX_QTY}
                      onClick={(e) => { e.stopPropagation(); onQty(i, l.qty + 1) }}
                    >
                      +
                    </button>
                  </div>
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{formatPaise(l.price)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{l.discountPerUnit > 0 ? `−${formatPaise(l.discountPerUnit * l.qty)}` : '—'}</td>
                <td className="px-2 py-1.5 text-right text-base font-semibold tabular-nums">{formatPaise(lineAmount(l))}</td>
                <td className="px-2 py-1.5">
                  <div className="flex justify-end gap-1">
                    <button type="button" className={stepClass} aria-label={`Edit ${l.productName}`} onClick={(e) => { e.stopPropagation(); onEdit(i) }}>
                      <Icon name="settings" className="size-4" />
                    </button>
                    <button type="button" className={`${stepClass} text-critical`} aria-label={`Remove ${l.productName}`} onClick={(e) => { e.stopPropagation(); onRemove(i) }}>
                      <Icon name="close" className="size-4" />
                    </button>
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
