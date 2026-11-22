import { useState, type FormEvent } from 'react'
import { Banner, Button, LoadingState } from '@boon/ui'
import { billDiscountGiven, discountLeft, remainingQty, type ReturnPick } from '../../lib/bill.ts'
import { formatPaise } from '../../lib/format.ts'
import { errorMessage, fieldClass } from '../../lib/forms.ts'
import { formatIst, type Receipt } from '../../lib/pos.ts'

/** STAFF and STORE_STAFF take returns until sale day + 3 (IST); owners and developers have no limit. */
export const RETURN_DAYS = 3

/** Today in IST as YYYY-MM-DD. */
export const istToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now)

/** True when a limited role may no longer take this bill back. The API applies the same rule. */
export const returnBlocked = (receipt: Pick<Receipt, 'returnBy'> | undefined, limited: boolean, today = istToday()) =>
  !!receipt && limited && today > receipt.returnBy

const dayLabel = (ymd: string) =>
  new Date(`${ymd}T00:00:00+05:30`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })

/**
 * The bill number for what was typed at the till, any case. "12" means this shop's bill 12 (POSB1-00012);
 * "posb2-12" is POSB2-00012; a full number is used as is. Older bills: "pos-123" is POS-000123.
 */
export const toOrderNo = (s: string, billPrefix: string | null) => {
  const typed = s.trim().toUpperCase()
  if (/^\d{1,6}$/.test(typed)) return billPrefix ? `${billPrefix}-${typed.padStart(5, '0')}` : typed
  const old = /^POS-?(\d{1,6})$/.exec(typed)
  if (old) return `POS-${old[1].padStart(6, '0')}`
  const short = /^([A-Z]{2,8}\d{0,3})-(\d{1,5})$/.exec(typed)
  return short ? `${short[1]}-${short[2].padStart(5, '0')}` : typed
}

const stepClass = 'inline-flex size-11 items-center justify-center rounded-lg border border-line-strong bg-surface text-lg font-semibold hover:border-night disabled:opacity-40'

/**
 * Return mode: find the bill by its number (no phone lookup), choose lines and quantities. Only unused, undamaged items
 * come back, and they go back into stock. Items added to the bill below become an exchange; the right panel shows the net.
 */
export function ReturnPanel({
  billPrefix,
  orderNo,
  onOrderNo,
  receipt,
  loading,
  error,
  picks,
  onPicks,
  reason,
  onReason,
  limited,
  unusedConfirmed,
  onUnusedConfirmed,
  damaged,
  onDamaged,
  takeBackText,
  onTakeBackText,
}: {
  /** This shop's bill prefix, so a bare "12" finds its bill 12. */
  billPrefix: string | null
  orderNo: string | null
  onOrderNo: (orderNo: string | null) => void
  receipt: Receipt | undefined
  loading: boolean
  error: unknown
  picks: ReturnPick[]
  onPicks: (picks: ReturnPick[]) => void
  reason: string
  onReason: (reason: string) => void
  /** STAFF and STORE_STAFF: the 3-day rule applies. */
  limited: boolean
  unusedConfirmed: boolean
  onUnusedConfirmed: (confirmed: boolean) => void
  /** Damaged when bought: the only return refunded (in cash); recorded as damaged, not put back into stock. */
  damaged: boolean
  onDamaged: (damaged: boolean) => void
  /** Rupees of the bill's discount the cashier takes back on this return; '' means none. */
  takeBackText: string
  onTakeBackText: (text: string) => void
}) {
  const [lookup, setLookup] = useState('')
  const [lookupError, setLookupError] = useState<string | null>(null)

  const onFind = (e: FormEvent) => {
    e.preventDefault()
    const q = lookup.trim()
    if (!q) return setLookupError('Enter the bill number from the receipt.')
    setLookupError(null)
    onOrderNo(toOrderNo(q, billPrefix))
  }

  const blocked = returnBlocked(receipt, limited)
  const given = receipt ? billDiscountGiven(receipt) : 0
  const discLeft = receipt ? discountLeft(receipt) : 0
  const pickFor = (id: number) => picks.find((p) => p.orderItemId === id)
  const setPick = (id: number, qty: number) =>
    onPicks([...picks.filter((p) => p.orderItemId !== id), ...(qty > 0 ? [{ orderItemId: id, qty, condition: 'RESTOCK' as const }] : [])])

  return (
    <section aria-labelledby="return-heading" className="shrink-0 rounded-xl border-2 border-tangerine bg-tangerine-50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="return-heading" className="text-base font-semibold">
          Return / exchange{receipt ? ` · ${receipt.orderNo}` : ''}
        </h2>
        {orderNo && (
          <button type="button" onClick={() => { onOrderNo(null); onPicks([]) }} className="min-h-11 rounded-lg px-3 text-sm font-medium text-indigo hover:bg-surface">
            Another bill
          </button>
        )}
      </div>

      {!orderNo && (
        <>
          <form onSubmit={onFind} className="mt-2 flex gap-2">
            <label className="flex-1">
              <span className="sr-only">Bill number</span>
              <input
                value={lookup}
                onChange={(e) => setLookup(e.target.value)}
                placeholder={`Bill no. from the receipt (e.g. 12 or ${billPrefix ?? 'POSB1'}-00012)`}
                autoComplete="off"
                required
                aria-describedby="return-rule"
                className={`${fieldClass} h-12 w-full text-base`}
              />
            </label>
            <Button type="submit" variant="primary" className="min-h-12 px-5">
              Find bill
            </Button>
          </form>
          {lookupError && <p role="alert" className="mt-1 text-sm text-critical">{lookupError}</p>}
          <p id="return-rule" className="mt-2 text-xs text-ink/70">
            {limited
              ? `Returns are exchange only — no refunds. They need the bill number and are taken up to ${RETURN_DAYS} days after the sale day. Unused, undamaged items only.`
              : 'Returns are exchange only — no refunds. They need the bill number. Owners can take a return on any day. Unused, undamaged items only.'}
          </p>
        </>
      )}

      {orderNo && loading && <LoadingState label="Loading bill…" />}
      {orderNo && !!error && <Banner title="Bill not loaded">{errorMessage(error, 'Could not load that bill.')}</Banner>}
      {receipt && (
        <div className="mt-2 space-y-2">
          <p className="text-sm text-ink/70">
            {formatIst(receipt.createdAt)} · {receipt.customer ? `${receipt.customer.name} ${receipt.customer.phone.slice(-10)}` : 'Walk-in'} · paid{' '}
            {formatPaise(receipt.total)}
          </p>
          {blocked ? (
            <Banner title="Past the return window">
              This bill could be returned until {dayLabel(receipt.returnBy)}. Returns and exchanges are accepted only within {RETURN_DAYS} days of the sale.
            </Banner>
          ) : (
            <p className="text-xs text-ink/70">
              {limited ? `Return or exchange by ${dayLabel(receipt.returnBy)}.` : `Staff could return this until ${dayLabel(receipt.returnBy)}; you have no limit.`}
            </p>
          )}
          {!blocked && <ul className="max-h-[min(36vh,18rem)] divide-y divide-line overflow-y-auto overscroll-contain rounded-lg border border-line bg-surface">
            {receipt.items.map((item) => {
              const left = remainingQty(item)
              const pick = pickFor(item.id)
              const qty = pick?.qty ?? 0
              return (
                <li key={item.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <span className="min-w-40 flex-1">
                    <span className="block font-medium">
                      {item.productName} · {item.variantLabel}
                    </span>
                    <span className="text-xs text-ink/60">
                      {item.sku} · {formatPaise(item.price)} · {left} of {item.qty} returnable
                    </span>
                  </span>
                  <span className="flex items-center gap-1">
                    <button type="button" className={stepClass} disabled={qty <= 0} aria-label={`Return one less ${item.productName}`} onClick={() => setPick(item.id, qty - 1)}>
                      −
                    </button>
                    <span className="w-8 text-center font-semibold tabular-nums" aria-label={`${qty} to return`}>
                      {qty}
                    </span>
                    <button type="button" className={stepClass} disabled={qty >= left} aria-label={`Return one more ${item.productName}`} onClick={() => setPick(item.id, qty + 1)}>
                      +
                    </button>
                  </span>
                </li>
              )
            })}
          </ul>}
          {!blocked && (
            <div className="rounded-lg bg-surface px-3 py-2 text-sm">
              <p className="font-medium">Discount given on this bill: {formatPaise(given)}</p>
              {given - discLeft > 0 && (
                <p className="text-xs text-ink/70">{formatPaise(given - discLeft)} already taken back on earlier returns</p>
              )}
              {discLeft > 0 ? (
                <label className="mt-2 block">
                  <span className="mb-1 block font-medium">Take back from the discount</span>
                  <span className="flex gap-2">
                    <input
                      value={takeBackText}
                      onChange={(e) => onTakeBackText(e.target.value)}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="0"
                      aria-describedby="take-back-help"
                      className={`${fieldClass} h-11 w-full`}
                    />
                    <button
                      type="button"
                      onClick={() => onTakeBackText((discLeft / 100).toFixed(2).replace(/\.00$/, ''))}
                      className="min-h-11 shrink-0 rounded-lg border border-line-strong px-3 font-medium hover:border-night"
                    >
                      All {formatPaise(discLeft)}
                    </button>
                  </span>
                  <span id="take-back-help" className="mt-1 block text-xs text-ink/70">
                    Up to {formatPaise(discLeft)}
                  </span>
                </label>
              ) : (
                <p className="text-xs text-ink/70">No discount left to take back</p>
              )}
            </div>
          )}
          {!blocked && (
            <label className="flex min-h-11 items-start gap-2 rounded-lg bg-surface px-3 py-2 text-sm">
              <input type="checkbox" checked={damaged} onChange={(e) => onDamaged(e.target.checked)} className="mt-0.5 size-5" />
              <span>
                <span className="font-medium">Item was damaged when bought — give cash refund</span>
                <span className="block text-xs text-ink/70">Write a note on the damage below. Damaged items do not go back into stock.</span>
              </span>
            </label>
          )}
          {!blocked && !damaged && (
            <label className="flex min-h-11 items-start gap-2 rounded-lg bg-surface px-3 py-2 text-sm">
              <input
                type="checkbox"
                checked={unusedConfirmed}
                onChange={(e) => onUnusedConfirmed(e.target.checked)}
                className="mt-0.5 size-5"
              />
              <span>
                <span className="font-medium">I checked: every item is unused and undamaged, with tags on.</span>
                <span className="block text-xs text-ink/70">Damaged items are not taken back. Returned items go back into stock.</span>
              </span>
            </label>
          )}
          <label className="block text-sm">
            <span className="mb-1 block font-medium">{damaged ? 'Note on the damage (required)' : 'Reason (optional)'}</span>
            <input
              value={reason}
              maxLength={200}
              required={damaged}
              minLength={damaged ? 5 : undefined}
              onChange={(e) => onReason(e.target.value)}
              className={`${fieldClass} h-11 w-full`}
            />
          </label>
          <p className="text-xs text-ink/70">
            Returns are exchange only — no refunds. Scan or add new items below worth at least the return value.
          </p>
        </div>
      )}
    </section>
  )
}
