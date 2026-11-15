import { load } from '@cashfreepayments/cashfree-js'
import { useState } from 'react'
import { errorMessage } from '../lib/api.ts'
import { retryPayment } from '../lib/orders.ts'

/** Reopens Cashfree for a pending order. The page redirects away on success, so only failures update state. */
export function PayNowButton({ orderNo, className }: { orderNo: string; className?: string }) {
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function pay() {
    setError(null)
    setOpening(true)
    try {
      const started = await retryPayment(orderNo)
      const cashfree = await load({ mode: started.cashfreeEnv })
      if (!cashfree) throw new Error('Cashfree SDK unavailable')
      const result = await cashfree.checkout({ paymentSessionId: started.paymentSessionId, redirectTarget: '_self' })
      if (result?.error) {
        setError(`Payment could not be opened: ${result.error.message ?? 'please try again'}.`)
        setOpening(false)
      }
    } catch (err) {
      setError(errorMessage(err, 'Could not open payment. Please try again.'))
      setOpening(false)
    }
  }

  return (
    <div>
      <button type="button" onClick={pay} disabled={opening} aria-busy={opening} className={className}>
        {opening ? 'Opening payment…' : 'Pay now'}
      </button>
      {error && (
        <p role="alert" className="mt-3 text-sm text-berry-700">
          {error}
        </p>
      )}
    </div>
  )
}
