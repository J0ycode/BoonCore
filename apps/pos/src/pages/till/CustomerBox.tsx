import { useQuery } from '@tanstack/react-query'
import type { RefObject } from 'react'
import { Spinner } from '@boon/ui'
import { formatPaise } from '../../lib/format.ts'
import { fieldClass } from '../../lib/forms.ts'
import { findCustomer, formatIst } from '../../lib/pos.ts'

const PHONE = /^(?:\+91|91|0)?[6-9]\d{9}$/
export const cleanPhone = (s: string) => s.replace(/[\s-]/g, '')
export const phoneValid = (s: string) => PHONE.test(cleanPhone(s))

/** Phone lookup with history, a quick-add name for new customers, and "Walk-in" when the phone is empty. */
export function CustomerBox({
  phone,
  name,
  onPhone,
  onName,
  phoneRef,
}: {
  phone: string
  name: string
  onPhone: (phone: string) => void
  onName: (name: string) => void
  phoneRef: RefObject<HTMLInputElement | null>
}) {
  const valid = phoneValid(phone)
  const customer = useQuery({
    queryKey: ['pos', 'customer', cleanPhone(phone).slice(-10)],
    queryFn: () => findCustomer(cleanPhone(phone)),
    enabled: valid,
    staleTime: 30_000,
  })
  const found = valid ? customer.data : undefined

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
