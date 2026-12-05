import { Icon } from '@boon/ui'
import { lineAmount, lineSaving, MAX_QTY, maxPrice, priceAdjustable, type BillLine } from '../../lib/bill.ts'
import { formatPaise } from '../../lib/format.ts'
import type { LineField } from './dialogs.tsx'

const stepClass =
  'inline-flex size-12 items-center justify-center rounded-lg border border-line-strong bg-surface text-xl font-semibold hover:border-night disabled:opacity-40'
const iconClass = 'inline-flex size-11 items-center justify-center rounded-lg text-ink/70 hover:bg-mist hover:text-ink'

/**
 * The cart. The selected line (↑↓ or tap) is what + − Del F4 F5 F6 act on. Lines are keyed by variant id,
 * which is stable because each variant has one line. One row per line on tablets and desktops; on phones each
 * line stacks into two rows (item and amount, then the qty stepper and line actions), so nothing scrolls sideways.
 */
export function BillGrid({
  lines,
  selected,
  onSelect,
  onQty,
  onRemove,
  onEdit,
  pricesLocked = false,
}: {
  lines: BillLine[]
  selected: number
  onSelect: (index: number) => void
  onQty: (index: number, qty: number) => void
  onRemove: (index: number) => void
  onEdit: (index: number, field?: LineField) => void
  /** Boon Credits are on the bill: prices stay at MRP, so the price buttons are hidden. */
  pricesLocked?: boolean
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
  const cols = 'sm:grid-cols-[2rem_minmax(0,1fr)_auto_7rem_auto]'
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface">
      <div aria-hidden="true" className={`hidden shrink-0 items-center gap-x-3 border-b border-line bg-mist px-3 py-2 text-xs font-semibold tracking-wide text-ink/70 uppercase sm:grid ${cols}`}>
        <span className="text-right">#</span>
        <span>Item</span>
        <span className="text-center">Qty</span>
        <span className="text-right">Amount</span>
        <span className="w-[5.75rem]" />
      </div>
      <ol aria-label="Bill lines. Use the arrow keys to select a line." className="min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-contain">
        {lines.map((l, i) => {
          const isSelected = i === selected
          const saving = lineSaving(l)
          return (
            <li
              key={l.variantId}
              aria-current={isSelected ? 'true' : undefined}
              onClick={() => onSelect(i)}
              className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-3 py-2.5 ${cols} ${isSelected ? 'bg-indigo-50 outline-2 -outline-offset-2 outline-indigo' : ''}`}
            >
              <span className="hidden text-right text-sm tabular-nums text-ink/60 sm:block">{i + 1}</span>
              <div className="min-w-0">
                <p className="text-base leading-snug font-semibold [overflow-wrap:anywhere] max-sm:line-clamp-2" title={`${l.productName} · ${l.label}`}>
                  {l.productName} <span className="font-normal text-ink/70">· {l.label}</span>
                </p>
                <p className="mt-0.5 flex flex-wrap gap-x-2 text-[13px] text-ink/70 tabular-nums">
                  <span className="font-mono text-xs leading-5">{l.sku}</span>
                  <span>
                    {priceAdjustable(l) ? `MRP ${formatPaise(maxPrice(l))} · Min ${formatPaise(l.listPrice)}` : 'Fixed price'}
                  </span>
                </p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] tabular-nums">
                  {priceAdjustable(l) && !pricesLocked ? (
                    <button
                      type="button"
                      aria-label={`Price ${formatPaise(l.price)} each. Change price of ${l.productName}`}
                      onClick={(e) => { e.stopPropagation(); onEdit(i, 'price') }}
                      className="rounded-md border border-line-strong px-2 py-0.5 font-semibold whitespace-nowrap hover:border-night max-sm:min-h-11"
                    >
                      Price {formatPaise(l.price)}
                    </button>
                  ) : (
                    <span className="font-semibold whitespace-nowrap">Price {formatPaise(l.price)}</span>
                  )}
                  {saving > 0 && (
                    <span className="font-medium text-success">
                      You save {formatPaise(saving)}
                      {l.qty > 1 && ` (${formatPaise(saving / l.qty)} × ${l.qty})`}
                    </span>
                  )}
                </p>
                {l.note && <p className="text-xs text-ink/60 [overflow-wrap:anywhere]">Note: {l.note}</p>}
              </div>
              <div className="flex items-center gap-1 max-sm:order-2">
                <button type="button" className={stepClass} aria-label={`One less ${l.productName}`} onClick={(e) => { e.stopPropagation(); onQty(i, l.qty - 1) }}>
                  −
                </button>
                <button
                  type="button"
                  aria-label={`Quantity ${l.qty}. Change quantity of ${l.productName}`}
                  onClick={(e) => { e.stopPropagation(); onEdit(i) }}
                  className="inline-flex h-12 min-w-12 items-center justify-center rounded-lg px-1 text-xl font-bold tabular-nums hover:bg-mist"
                >
                  {l.qty}
                </button>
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
              <p className="text-right text-lg font-bold whitespace-nowrap tabular-nums max-sm:order-1">{formatPaise(lineAmount(l))}</p>
              <div className="flex justify-end gap-1 max-sm:order-3">
                <button type="button" className={iconClass} aria-label={`Edit ${l.productName}`} onClick={(e) => { e.stopPropagation(); onEdit(i) }}>
                  <Icon name="settings" className="size-5" />
                </button>
                <button type="button" className={`${iconClass} text-critical hover:text-critical`} aria-label={`Remove ${l.productName}`} onClick={(e) => { e.stopPropagation(); onRemove(i) }}>
                  <Icon name="trash" className="size-5" />
                </button>
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
