import { useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { errorMessage, formatPrice } from '../lib/api.ts'
import { retryPayment, type CheckoutStarted } from '../lib/orders.ts'
import { INLINE_HEIGHT_PX, payByRedirect, payInline, verifyPath } from '../lib/payment.ts'
import { ShieldIcon } from './Icons.tsx'

/**
 * Cashfree's payment form embedded on our page. A finished attempt goes to the verify page, which asks the API
 * for the real status; cancelling only closes the panel, so the order stays reserved and unpaid.
 */
export function PaymentPanel({ started, amount, onCancel }: { started: CheckoutStarted; amount?: number; onCancel: () => void }) {
  const id = useId()
  const navigate = useNavigate()
  const box = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [session, setSession] = useState(started)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    heading.current?.focus()
  }, [])

  useEffect(() => {
    let live = true
    const el = box.current
    const fail = (message: string) => {
      if (!live) return
      el?.replaceChildren()
      setError(message)
    }
    payInline(session, el).then(
      (outcome) => {
        if (!live) return
        if (outcome.kind === 'finished') navigate(verifyPath(session.orderNo))
        else if (outcome.kind === 'error') fail(outcome.message)
      },
      (err) => fail(errorMessage(err, 'Could not open payment. Please try again.')),
    )
    return () => {
      live = false
      el?.replaceChildren()
    }
  }, [session, navigate])

  const retry = async () => {
    setBusy(true)
    try {
      // A fresh session from the API is valid even when the previous one has expired.
      const next = await retryPayment(session.orderNo)
      setError(null)
      setSession(next)
    } catch (err) {
      setError(errorMessage(err, 'Could not restart payment. Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  const redirect = async () => {
    setBusy(true)
    try {
      const outcome = await payByRedirect(session)
      if (outcome.kind === 'error') setError(outcome.message)
    } catch (err) {
      setError(errorMessage(err, 'Could not open payment. Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className="mx-auto w-full max-w-lg">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className="type-h2 outline-none">Pay securely</h2>
        {amount !== undefined && <p className="text-lg font-semibold">{formatPrice(amount)}</p>}
      </div>
      <p className="mt-1 flex items-center gap-2 text-sm text-muted">
        <ShieldIcon width={18} height={18} className="shrink-0 text-indigo" />
        Order {session.orderNo} · Secure payment by Cashfree
      </p>

      {error && (
        <div role="alert" className="mt-4 rounded-card bg-berry-50 p-4 text-sm">
          <p className="font-semibold text-berry-700">{error}</p>
          <p className="mt-1 text-muted">Your order is still reserved. No money is taken unless the payment succeeds.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" onClick={retry} disabled={busy} aria-busy={busy} className="btn-primary">Retry payment</button>
            <button type="button" onClick={redirect} disabled={busy} className="btn-secondary">Pay on Cashfree's page</button>
          </div>
        </div>
      )}

      <div className="relative mt-4" hidden={error !== null}>
        <p aria-hidden className="absolute inset-x-0 top-10 text-center text-sm text-muted">Loading payment options…</p>
        <div ref={box} className="relative w-full overflow-hidden" style={{ minHeight: INLINE_HEIGHT_PX }} />
      </div>

      <button type="button" onClick={onCancel} className="btn-secondary mt-4 w-full">
        Cancel and go back
      </button>
    </section>
  )
}
