import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { PayNowButton } from '../components/PayNowButton.tsx'
import { request } from '../lib/api.ts'
import { POLL_INTERVAL_MS, paymentOutcome, type OrderStatus } from '../lib/orders.ts'

export function CheckoutReturnPage() {
  const [params] = useSearchParams()
  const orderNo = params.get('order_id') ?? ''
  const qc = useQueryClient()
  const [startedAt] = useState(() => Date.now())

  useEffect(() => {
    // Checkout empties the server cart and payment changes order history; drop the cached copies.
    void qc.invalidateQueries({ queryKey: ['cart'] })
    void qc.invalidateQueries({ queryKey: ['orders'] })
  }, [qc])

  const status = useQuery({
    queryKey: ['payment-status', orderNo],
    queryFn: () =>
      request<{ orderNo: string; status: OrderStatus; paid: boolean }>('GET', `/orders/${encodeURIComponent(orderNo)}/payment-status`),
    enabled: orderNo !== '',
    retry: false,
    refetchInterval: (q) => (paymentOutcome(q.state.data?.status, Date.now() - startedAt) === 'polling' ? POLL_INTERVAL_MS : false),
  })

  const outcomeStatus = status.data?.status
  useEffect(() => {
    // A released order puts its items back in the server cart.
    if (outcomeStatus === 'CANCELLED' || outcomeStatus === 'EXPIRED') void qc.invalidateQueries({ queryKey: ['cart'] })
  }, [qc, outcomeStatus])

  const lastCheck = Math.max(status.dataUpdatedAt, status.errorUpdatedAt)
  const outcome = paymentOutcome(status.data?.status, lastCheck ? lastCheck - startedAt : 0)

  useEffect(() => {
    // The browser can restore the checkout page's scroll position on the way back from Cashfree, which hides
    // the result below the fold. Bring the outcome into view whenever it changes.
    window.scrollTo({ top: 0 })
  }, [outcome])

  if (!orderNo) {
    return (
      <section className="mx-auto max-w-xl px-4 py-24 text-center">
        <h1 className="type-h1">No order to check</h1>
        <Link to="/account" className={`btn-primary mt-6`}>Go to my orders</Link>
      </section>
    )
  }

  return (
    <section className="mx-auto max-w-xl px-4 py-24 text-center" aria-live="polite" aria-busy={outcome === 'polling'}>
      {outcome === 'paid' ? (
        <>
          <h1 className="type-h1">Thank you! Your order is confirmed.</h1>
          <p className="mt-3 text-muted">
            Order number <strong>{orderNo}</strong>
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link to={`/account/orders/${orderNo}`} className="btn-primary">View order</Link>
            <Link to="/" className="btn-secondary">Continue shopping</Link>
          </div>
        </>
      ) : outcome === 'failed' ? (
        <>
          <h1 className="type-h1">Payment was not completed</h1>
          <p className="mt-3 text-muted">
            Order {orderNo} was not paid and has been cancelled. Your items are back in your cart, subject to stock. If any amount was
            debited, it will be refunded to you.
          </p>
          <Link to="/cart" className={`btn-primary mt-8`}>Go to cart</Link>
        </>
      ) : outcome === 'pending' ? (
        <>
          <h1 className="type-h1">We're still confirming your payment</h1>
          <p className="mt-3 text-muted">
            This can take a few minutes. We'll update order <strong>{orderNo}</strong> as soon as the bank confirms. You can check its status
            under My orders.
          </p>
          <p className="mt-3 text-muted">If the payment did not go through, you can try again while the order is still reserved.</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <PayNowButton orderNo={orderNo} className="btn-primary" />
            <Link to={`/account/orders/${orderNo}`} className="btn-secondary">View order</Link>
          </div>
        </>
      ) : (
        <>
          <h1 className="type-h1">Confirming your payment…</h1>
          <p className="mt-3 text-muted">Please don't close this page.</p>
        </>
      )}
    </section>
  )
}
