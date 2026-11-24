import type { ReactNode, RefObject } from 'react'
import {
  DAMAGED_REFUND_LABEL,
  exchangeRows,
  exchangeShortfall,
  exchangeSplit,
  shortfallMessage,
  type BillTotals,
  type ReturnBreakdown,
} from '../../lib/bill.ts'
import { formatPaise } from '../../lib/format.ts'
import { fieldClass } from '../../lib/forms.ts'
import type { PosSettings } from '../../lib/pos.ts'

function Row({ label, value, tone }: { label: ReactNode; value: ReactNode; tone?: 'muted' | 'save' }) {
  return (
    <div className={`flex justify-between gap-2 ${tone === 'muted' ? 'text-ink/60' : tone === 'save' ? 'text-success' : ''}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  )
}

const minus = (n: number) => (n > 0 ? `−${formatPaise(n)}` : formatPaise(0))

/** Bill summary with the bill discount control. In return mode it shows the returned value and the net. */
export function SummaryPanel({
  totals,
  settings,
  discountType,
  discountText,
  discountError,
  onDiscountType,
  onDiscountText,
  discountRef,
  discountLocked = false,
  returned,
  damaged,
}: {
  totals: BillTotals
  settings: PosSettings | undefined
  discountType: 'FLAT' | 'PERCENT'
  discountText: string
  discountError: string | null
  onDiscountType: (type: 'FLAT' | 'PERCENT') => void
  onDiscountText: (text: string) => void
  discountRef: RefObject<HTMLInputElement | null>
  /** Boon Credits are on the bill: no bill discount (credits and discounts do not mix). */
  discountLocked?: boolean
  /** Set in return mode: the lines being returned, priced as the API does. */
  returned: ReturnBreakdown | null
  /** The return was ticked as damaged when bought: what the new items do not use is refunded in cash. */
  damaged: boolean
}) {
  const split = exchangeSplit(totals.total, returned?.net ?? null)
  // Returns are exchange only: anything else must be covered by new items, so nothing is shown as paid back.
  const refund = damaged ? split.refund : 0
  const due = split.due
  const short = exchangeShortfall(totals.total, returned?.net ?? null, damaged)
  const bigLabel = returned === null ? 'Grand total' : refund > 0 ? DAMAGED_REFUND_LABEL : 'Total amount to pay'
  return (
    <section aria-labelledby="summary-heading" className="rounded-xl border border-line bg-surface p-3">
      <h2 id="summary-heading" className="sr-only">
        Bill summary
      </h2>
      <dl className="space-y-0.5 text-sm">
        <Row label="Items / qty" value={`${totals.itemCount} / ${totals.totalQty}`} tone="muted" />
        <Row label="Subtotal at MRP" value={formatPaise(totals.mrpTotal)} />
        {totals.itemSavings > 0 && <Row label="Discount on items (off MRP)" value={minus(totals.itemSavings)} tone="save" />}
      </dl>
      <div className="mt-2 flex items-end gap-2">
        <label className="flex-1 text-sm">
          <span className="mb-1 block font-medium">Bill discount</span>
          <input
            ref={discountRef}
            value={discountText}
            onChange={(e) => onDiscountText(e.target.value)}
            disabled={discountLocked}
            inputMode="decimal"
            placeholder="0"
            aria-invalid={!!discountError}
            aria-describedby="discount-help"
            className={`${fieldClass} h-11 w-full text-base disabled:bg-mist disabled:opacity-60`}
          />
        </label>
        <div role="group" aria-label="Discount type" className="flex overflow-hidden rounded-lg border border-line-strong">
          {(['FLAT', 'PERCENT'] as const).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={discountType === t}
              onClick={() => onDiscountType(t)}
              disabled={discountLocked}
              className={`h-11 w-12 text-sm font-semibold ${discountType === t ? 'bg-night text-on-night' : 'bg-surface hover:bg-mist'} disabled:opacity-40`}
            >
              {t === 'FLAT' ? '₹' : '%'}
            </button>
          ))}
        </div>
      </div>
      <p id="discount-help" className={`mt-1 text-xs ${discountError ? 'text-critical' : 'text-ink/60'}`}>
        {discountError ??
          (discountLocked
            ? 'No discounts while Boon Credits are used. Clear the credits to give a discount.'
            : settings ? `Staff limit: ${settings.maxBillDiscountPct}% a bill. More needs owner approval.` : '')}
      </p>
      <dl className="mt-2 space-y-0.5 border-t border-line pt-2 text-sm">
        {totals.billDiscount > 0 && <Row label="Bill discount" value={minus(totals.billDiscount)} tone="save" />}
        {totals.creditDiscount > 0 && <Row label="Boon Credits" value={minus(totals.creditDiscount)} tone="save" />}
        {totals.totalSavings > 0 && <Row label="You saved" value={formatPaise(totals.totalSavings)} tone="save" />}
        {totals.roundOff !== 0 && (
          <Row label="Round off" value={`${totals.roundOff > 0 ? '+' : '−'}${formatPaise(Math.abs(totals.roundOff))}`} tone="muted" />
        )}
        {returned !== null &&
          exchangeRows(totals.total, returned, null, damaged ? DAMAGED_REFUND_LABEL : null)
            .slice(0, -1)
            .map((r) => <Row key={r.label} label={r.label} value={r.value} />)}
      </dl>
      <div aria-live="polite" aria-atomic="true" className="mt-2 flex items-baseline justify-between gap-2 rounded-lg bg-night px-3 py-2 text-on-night">
        <span className="text-sm font-medium tracking-wide uppercase">{bigLabel}</span>
        <span className="font-display text-4xl font-bold tabular-nums xl:text-5xl">{formatPaise(refund > 0 ? refund : due)}</span>
      </div>
      {short > 0 && (
        <p role="status" className="mt-2 rounded-lg bg-critical-bg px-3 py-2 text-sm font-semibold text-critical">
          {shortfallMessage(short)}
        </p>
      )}
    </section>
  )
}
