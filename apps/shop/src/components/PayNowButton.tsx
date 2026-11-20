import { useState } from 'react'
import { errorMessage } from '../lib/api.ts'
import { retryPayment, type CheckoutStarted } from '../lib/orders.ts'
import { PaymentPanel } from './PaymentPanel.tsx'

/** Reopens Cashfree for a pending order in a sheet on this page. A finished payment moves on to the verify page. */
export function PayNowButton({ orderNo, amount, className }: { orderNo: string; amount?: number; className?: string }) {
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [started, setStarted] = useState<CheckoutStarted | null>(null)

  async function pay() {
    setError(null)
    setOpening(true)
    try {
      setStarted(await retryPayment(orderNo))
    } catch (err) {
      setError(errorMessage(err, 'Could not open payment. Please try again.'))
    } finally {
      setOpening(false)
    }
  }

  const close = () => setStarted(null)

  return (
    <div>
      <button type="button" onClick={pay} disabled={opening || started !== null} aria-busy={opening} className={className}>
        {opening ? 'Opening payment…' : 'Pay now'}
      </button>
      {error && (
        <p role="alert" className="mt-3 text-sm text-berry-700">
          {error}
        </p>
      )}
      {started && (
        <div
          className="fixed inset-0 z-50 text-left"
          role="dialog"
          aria-modal="true"
          aria-label="Pay securely"
          onKeyDown={(e) => e.key === 'Escape' && close()}
        >
          <button type="button" aria-label="Close payment" className="absolute inset-0 bg-night/50" onClick={close} />
          <div className="absolute inset-x-0 bottom-0 max-h-[92vh] overflow-y-auto rounded-t-card bg-white px-4 py-5 shadow-lift sm:inset-x-auto sm:left-1/2 sm:top-1/2 sm:bottom-auto sm:w-full sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-card sm:p-6">
            <PaymentPanel started={started} amount={amount} onCancel={close} />
          </div>
        </div>
      )}
    </div>
  )
}
