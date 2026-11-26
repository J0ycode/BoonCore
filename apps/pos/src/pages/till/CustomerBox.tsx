import { useQuery } from '@tanstack/react-query'
import type { RefObject } from 'react'
import { Spinner } from '@boon/ui'
import { CREDIT_MIN_BILL, CREDIT_VALUE, maxCredits } from '../../lib/bill.ts'
import { formatPaise } from '../../lib/format.ts'
import { fieldClass } from '../../lib/forms.ts'
import { findCustomer, formatIst } from '../../lib/pos.ts'

const PHONE = /^(?:\+91|91|0)?[6-9]\d{9}$/
export const cleanPhone = (s: string) => s.replace(/[\s-]/g, '')
export const phoneValid = (s: string) => PHONE.test(cleanPhone(s))

/** The customer for a typed phone, shared by the customer box and the till (one cached lookup). */
export function useCustomer(phone: string) {
  const valid = phoneValid(phone)
  const customer = useQuery({
    queryKey: ['pos', 'customer', cleanPhone(phone).slice(-10)],
    queryFn: () => findCustomer(cleanPhone(phone)),
    enabled: valid,
    staleTime: 30_000,
  })
  return { valid, customer, found: valid ? customer.data : undefined }
}

/**
 * Phone lookup with history, a quick-add name for new customers, and "Walk-in" when the phone is empty. Shows the
 * Boon Credits balance and, on a bill of Rs 2000+ (`bill`: at MRP, before credits), how many to use. Credits are only
 * for a saved customer (a phone number), and using them removes the bill's discounts (`discounted`).
 */
export function CustomerBox({
  phone,
  name,
  onPhone,
  onName,
  phoneRef,
  bill,
  credits,
  discounted,
  onCredits,
  extraBalance = 0,
}: {
  phone: string
  name: string
  onPhone: (phone: string) => void
  onName: (name: string) => void
  phoneRef: RefObject<HTMLInputElement | null>
  bill: number
  credits: number
  discounted: boolean
  onCredits: (credits: number) => void
  /** Bill edits: credits the bill being edited used, less what it earned, which the edit frees again. */
  extraBalance?: number
}) {
  const { valid, customer, found } = useCustomer(phone)
  const balance = Math.max(0, (found?.credits?.balance ?? 0) + extraBalance)
  const usable = maxCredits(balance, bill)

  return (
    <section aria-labelledby="customer-heading" className="rounded-xl border border-line bg-surface p-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="customer-heading" className="text-sm font-semibold">
          Customer <span className="font-normal text-ink/60">(F7)</span>
        </h2>
        {phone && (
          <button type="button" onClick={() => { onPhone(''); onName('') }} className="min-h-11 rounded-lg px-3 text-sm font-medium text-indigo hover:bg-mist">
            Walk-in
          </button>
        )}
      </div>
      <label className="mt-1 block text-sm">
        <span className="sr-only">Customer mobile number</span>
        <input
          ref={phoneRef}
          value={phone}
          onChange={(e) => onPhone(e.target.value)}
          inputMode="tel"
          autoComplete="off"
          placeholder="Mobile number (blank = walk-in)"
          aria-invalid={phone.trim() !== '' && !valid}
          className={`${fieldClass} h-11 w-full text-base`}
        />
      </label>
      {phone.trim() !== '' && !valid && <p className="mt-1 text-xs text-critical">Enter a 10-digit Indian mobile number.</p>}
      <div aria-live="polite" className="mt-2 text-sm">
        {valid && customer.isFetching && !found && <Spinner />}
        {valid && customer.isError && <p className="text-critical">Could not look up this number. You can still finish the bill.</p>}
        {found && (
          <div>
            <p className="font-semibold">{found.name}</p>
            <p className="font-mono text-xs text-ink/70">{found.phone}</p>
            <dl className="mt-1.5 grid grid-cols-3 gap-2 rounded-lg bg-mist/60 p-2 text-center">
              <div>
                <dt className="text-[11px] text-ink/60">Shop visits</dt>
                <dd className="font-semibold tabular-nums">{found.shopVisits}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-ink/60">Online orders</dt>
                <dd className="font-semibold tabular-nums">{found.onlineOrders}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-ink/60">Total purchase</dt>
                <dd className="font-semibold tabular-nums">{formatPaise(found.totalSpend)}</dd>
              </div>
            </dl>
            {found.credits && (
              <div className="mt-1.5 rounded-lg bg-mist/60 p-2">
                <p className="flex justify-between gap-2">
                  <span className="font-medium">Boon Credits</span>
                  <span className="font-semibold tabular-nums">
                    {balance} ({formatPaise(balance * CREDIT_VALUE)})
                  </span>
                </p>
                {found.credits.nextExpiry && (
                  <p className="text-xs text-ink/70">
                    {found.credits.nextExpiry.credits} expire on {formatIst(found.credits.nextExpiry.at)}
                  </p>
                )}
                {balance > 0 && usable === 0 && (
                  <p className="text-xs text-ink/70">Usable on bills of {formatPaise(CREDIT_MIN_BILL)} or more.</p>
                )}
                {usable > 0 && (
                  <div className="mt-1.5 flex items-end gap-2">
                    <label className="block flex-1 text-xs font-medium">
                      Use credits (up to {usable})
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={usable}
                        value={credits || ''}
                        onChange={(e) => onCredits(Math.max(0, Math.min(usable, Math.floor(Number(e.target.value) || 0))))}
                        className={`${fieldClass} mt-1 h-11 w-full text-base`}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => onCredits(credits === usable ? 0 : usable)}
                      className="min-h-11 rounded-lg px-3 text-sm font-medium text-indigo hover:bg-mist"
                    >
                      {credits === usable ? 'Clear' : 'Use all'}
                    </button>
                  </div>
                )}
                {usable > 0 && (
                  <p className="mt-1 text-xs text-ink/70">
                    {credits > 0
                      ? 'No item or bill discounts while credits are used.'
                      : discounted
                        ? 'Using credits removes the item and bill discounts.'
                        : 'Credits cannot be combined with discounts.'}
                  </p>
                )}
              </div>
            )}
            {found.lastVisit && (
              <p className="mt-1 text-xs text-ink/70">
                Last visit {formatIst(found.lastVisit.at)} at {found.lastVisit.shop}
              </p>
            )}
            {found.recent.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-xs text-ink/70">
                {found.recent.map((b) => (
                  <li key={b.orderNo} className="flex justify-between gap-2">
                    <span className="font-mono">{b.orderNo}</span>
                    <span>{formatIst(b.createdAt)}</span>
                    <span className="tabular-nums">{formatPaise(b.total)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {valid && customer.isSuccess && !found && (
          <label className="block">
            <span className="mb-1 block text-xs font-medium">New customer: name (optional)</span>
            <input value={name} maxLength={80} onChange={(e) => onName(e.target.value)} className={`${fieldClass} h-11 w-full`} />
          </label>
        )}
        {!phone.trim() && <p className="text-ink/60">Walk-in customer</p>}
      </div>
    </section>
  )
}
