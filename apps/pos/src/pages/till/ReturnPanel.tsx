import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Banner, Button, LoadingState } from '@boon/ui'
import { remainingQty, type ReturnPick } from '../../lib/bill.ts'
import { formatPaise } from '../../lib/format.ts'
import { errorMessage, fieldClass } from '../../lib/forms.ts'
import { findCustomer, formatIst, type Customer, type Receipt, type ReturnCondition } from '../../lib/pos.ts'
import { cleanPhone, phoneValid } from './CustomerBox.tsx'

/** "123" and "pos-123" both mean POS-000123. */
const toOrderNo = (s: string) => {
  const digits = s.trim().toUpperCase().replace(/^POS-?/, '')
  return /^\d{1,6}$/.test(digits) ? `POS-${digits.padStart(6, '0')}` : s.trim().toUpperCase()
}

const stepClass = 'inline-flex size-11 items-center justify-center rounded-lg border border-line-strong bg-white text-lg font-semibold hover:border-night disabled:opacity-40'

/**
 * Return mode: find the bill by number or phone, choose lines, quantities and condition. Items added to the bill
 * below become an exchange; the right panel shows the net.
 */
export function ReturnPanel({
  orderNo,
  onOrderNo,
  receipt,
  loading,
  error,
  picks,
  onPicks,
  reason,
  onReason,
}: {
  orderNo: string | null
  onOrderNo: (orderNo: string | null) => void
  receipt: Receipt | undefined
  loading: boolean
  error: unknown
  picks: ReturnPick[]
  onPicks: (picks: ReturnPick[]) => void
  reason: string
  onReason: (reason: string) => void
}) {
  const [lookup, setLookup] = useState('')
  const customer = useMutation({ mutationFn: (phone: string) => findCustomer(phone) })
  const [matches, setMatches] = useState<Customer['recent'] | null>(null)

  const onFind = async (e: FormEvent) => {
    e.preventDefault()
    const q = lookup.trim()
    if (!q) return
    setMatches(null)
    if (phoneValid(q)) {
      const found = await customer.mutateAsync(cleanPhone(q)).catch(() => null)
      setMatches(found ? found.recent.filter((b) => b.channel === 'POS') : [])
      return
    }
    onOrderNo(toOrderNo(q))
  }

  const pickFor = (id: number) => picks.find((p) => p.orderItemId === id)
  const setPick = (id: number, qty: number, condition: ReturnCondition) =>
    onPicks([...picks.filter((p) => p.orderItemId !== id), ...(qty > 0 ? [{ orderItemId: id, qty, condition }] : [])])

  return (
    <section aria-labelledby="return-heading" className="rounded-xl border-2 border-tangerine bg-tangerine-50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="return-heading" className="text-base font-semibold">
          Return / exchange{receipt ? ` · ${receipt.orderNo}` : ''}
        </h2>
        {orderNo && (
          <button type="button" onClick={() => { onOrderNo(null); onPicks([]) }} className="min-h-11 rounded-lg px-3 text-sm font-medium text-indigo hover:bg-white">
            Another bill
          </button>
        )}
      </div>

      {!orderNo && (
        <form onSubmit={onFind} className="mt-2 flex gap-2">
          <label className="flex-1">
            <span className="sr-only">Bill number or customer mobile</span>
            <input
              value={lookup}
              onChange={(e) => setLookup(e.target.value)}
              placeholder="Bill no. (e.g. 123 or POS-000123) or mobile"
              autoComplete="off"
              className={`${fieldClass} h-12 w-full text-base`}
            />
          </label>
          <Button type="submit" variant="primary" loading={customer.isPending} className="min-h-12 px-5">
            Find bill
          </Button>
        </form>
      )}
      {customer.isError && <Banner>{errorMessage(customer.error)}</Banner>}
      {!orderNo && matches && (
        <div aria-live="polite" className="mt-2">
          {matches.length === 0 ? (
            <p className="text-sm">No shop bills for that number.</p>
          ) : (
            <ul className="grid gap-1 sm:grid-cols-3">
              {matches.map((b) => (
                <li key={b.orderNo}>
                  <button type="button" onClick={() => onOrderNo(b.orderNo)} className="min-h-11 w-full rounded-lg border border-line bg-white px-3 py-2 text-left text-sm hover:border-night">
                    <span className="block font-mono font-semibold">{b.orderNo}</span>
                    <span className="text-ink/70">
                      {formatIst(b.createdAt)} · {formatPaise(b.total)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {orderNo && loading && <LoadingState label="Loading bill…" />}
      {orderNo && !!error && <Banner title="Bill not loaded">{errorMessage(error, 'Could not load that bill.')}</Banner>}
      {receipt && (
        <div className="mt-2 space-y-2">
          <p className="text-sm text-ink/70">
            {formatIst(receipt.createdAt)} · {receipt.customer ? `${receipt.customer.name} ${receipt.customer.phone.slice(-10)}` : 'Walk-in'} · paid{' '}
            {formatPaise(receipt.total)}
          </p>
          <ul className="divide-y divide-line rounded-lg border border-line bg-white">
            {receipt.items.map((item) => {
              const left = remainingQty(item)
              const pick = pickFor(item.id)
              const qty = pick?.qty ?? 0
              const condition = pick?.condition ?? 'RESTOCK'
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
                    <button type="button" className={stepClass} disabled={qty <= 0} aria-label={`Return one less ${item.productName}`} onClick={() => setPick(item.id, qty - 1, condition)}>
                      −
                    </button>
                    <span className="w-8 text-center font-semibold tabular-nums" aria-label={`${qty} to return`}>
                      {qty}
                    </span>
                    <button type="button" className={stepClass} disabled={qty >= left} aria-label={`Return one more ${item.productName}`} onClick={() => setPick(item.id, qty + 1, condition)}>
                      +
                    </button>
                  </span>
                  <label className="text-xs">
                    <span className="sr-only">Condition of {item.productName}</span>
                    <select
                      value={condition}
                      disabled={qty === 0}
                      onChange={(e) => setPick(item.id, qty, e.target.value as ReturnCondition)}
                      className={`${fieldClass} h-11`}
                    >
                      <option value="RESTOCK">Restock</option>
                      <option value="DAMAGED">Damaged — don’t restock</option>
                    </select>
                  </label>
                </li>
              )
            })}
          </ul>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Reason (optional)</span>
            <input value={reason} maxLength={200} onChange={(e) => onReason(e.target.value)} className={`${fieldClass} h-11 w-full`} />
          </label>
          <p className="text-xs text-ink/70">Scan or add new items below to make this an exchange.</p>
        </div>
      )}
    </section>
  )
}
