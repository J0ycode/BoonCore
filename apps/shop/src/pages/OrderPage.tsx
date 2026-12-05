import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { LoginForm } from '../components/LoginForm.tsx'
import { OrderTimeline } from '../components/OrderTimeline.tsx'
import { PayNowButton } from '../components/PayNowButton.tsx'
import { ResponsiveImage } from '../components/ResponsiveImage.tsx'
import { ApiError, formatPrice } from '../lib/api.ts'
import { SIZES } from '../lib/images.ts'
import { CREDIT_MIN_BILL, CREDIT_VALUE, formatDate, statusLabels, useCredits, useOrder, useOrders } from '../lib/orders.ts'
import { useMe } from '../lib/shop.ts'

/** Boon Credits balance and the soonest expiry, shown above the orders. */
function BoonCredits() {
  const limited = Boolean(useMe().data?.limited)
  const credits = useCredits(!limited)
  // Unverified phone + name sign-in: credits cannot be used, so the balance is not shown either.
  if (limited) return <p className="mt-2 text-sm text-muted">Boon Credits: coming soon for this sign-in.</p>
  if (credits.isPending) return <p aria-busy className="mt-2 text-sm text-muted">Loading Boon Credits…</p>
  if (credits.isError) return <p className="mt-2 text-sm text-muted">Could not load your Boon Credits.</p>
  const { balance, nextExpiry } = credits.data
  return (
    <div className="mt-3 rounded-card border border-line p-4 text-sm">
      <p>
        <span className="font-semibold">Boon Credits: {balance}</span> (worth {formatPrice(balance * CREDIT_VALUE)})
      </p>
      {nextExpiry && (
        <p className="mt-1 text-muted">
          {nextExpiry.credits} {nextExpiry.credits === 1 ? 'credit expires' : 'credits expire'} on {formatDate(nextExpiry.at)}.
        </p>
      )}
      <p className="mt-1 text-muted">
        Earn 1 credit for every {formatPrice(50_000)} you spend, online or in our shops. Use them on orders of {formatPrice(CREDIT_MIN_BILL)} or
        more; each credit is {formatPrice(CREDIT_VALUE)} off and lasts 6 months.
      </p>
    </div>
  )
}

export function MyOrders() {
  const [page, setPage] = useState(1)
  const orders = useOrders(page)

  return (
    <section id="orders" aria-labelledby="orders-title" className="mt-10 scroll-mt-40">
      <h2 id="orders-title" className="type-h3 text-xl">My orders</h2>
      <BoonCredits />
      {orders.isPending ? (
        <p aria-busy className="mt-4 text-muted">Loading orders…</p>
      ) : orders.isError ? (
        <p className="mt-4 text-muted">Could not load your orders. Please try again.</p>
      ) : orders.data.items.length === 0 ? (
        <p className="mt-4 text-muted">
          No orders yet. <Link to="/" className="font-medium underline">Start shopping</Link>
        </p>
      ) : (
        <>
          <ul className="mt-4 grid gap-3" aria-busy={orders.isPlaceholderData}>
            {orders.data.items.map((o) => (
              <li key={o.orderNo}>
                {o.detailsHidden ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line p-4 text-sm">
                    <span>
                      <span className="block font-semibold">{o.orderNo}</span>
                      <time dateTime={o.createdAt} className="block text-muted">{formatDate(o.createdAt)}</time>
                    </span>
                    <span className="text-right">
                      <span className="block font-semibold">{formatPrice(o.total)}</span>
                      <span className="block text-muted">{statusLabels[o.status] ?? o.status}</span>
                    </span>
                  </div>
                ) : (
                  <Link
                    to={`/account/orders/${o.orderNo}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line p-4 text-sm hover:border-ink/30 focus-visible:outline-2 focus-visible:outline-sky-700"
                  >
                    <span>
                      <span className="block font-semibold">{o.orderNo}</span>
                      <span className="block text-muted">
                        {o.firstItemName}
                        {(o.itemCount ?? 0) > 1 && ` + ${(o.itemCount ?? 0) - 1} more`} · <time dateTime={o.createdAt}>{formatDate(o.createdAt)}</time>
                      </span>
                    </span>
                    <span className="text-right">
                      <span className="block font-semibold">{formatPrice(o.total)}</span>
                      <span className="block text-muted">{statusLabels[o.status] ?? o.status}</span>
                    </span>
                  </Link>
                )}
              </li>
            ))}
          </ul>
          {orders.data.pageCount > 1 && (
            <nav aria-label="Orders pages" className="mt-4 flex items-center gap-4 text-sm">
              <button type="button" className="btn-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </button>
              <span aria-live="polite">Page {orders.data.page} of {orders.data.pageCount}</span>
              <button
                type="button"
                className="btn-secondary"
                disabled={page >= orders.data.pageCount}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  )
}

function OrderDetailView({ orderNo }: { orderNo: string }) {
  const order = useOrder(orderNo)

  if (order.isPending) return <p aria-busy className="container-page py-20 text-center text-muted">Loading order…</p>
  if (order.isError) {
    const missing = order.error instanceof ApiError && (order.error.status === 404 || order.error.status === 400)
    return (
      <div className="container-page py-20 text-center">
        <p className="text-muted">{missing ? 'We could not find that order.' : 'Could not load this order. Please try again.'}</p>
        <Link to="/account" className="mt-4 inline-block font-medium underline">Back to my account</Link>
      </div>
    )
  }

  const o = order.data
  const a = o.shippingAddress
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <Link to="/account" className="text-sm font-medium underline">← My account</Link>
      <h1 className="mt-3 type-h1">Order {o.orderNo}</h1>
      <p className="mt-1 text-sm text-muted">
        Placed <time dateTime={o.createdAt}>{formatDate(o.createdAt)}</time> · {statusLabels[o.status] ?? o.status}
      </p>
      {o.canPay && (
        <div className="mt-5 rounded-card border border-tangerine/40 bg-tangerine-50 p-5">
          <p className="text-sm font-semibold">Payment not received yet</p>
          <p className="mt-1 text-sm text-muted">Your items are held for a short while. Pay now to confirm this order.</p>
          <div className="mt-3">
            <PayNowButton orderNo={o.orderNo} amount={o.total} className="btn-primary" />
          </div>
        </div>
      )}
      {o.refund && (
        <p role="status" className="mt-5 rounded-card bg-mist p-4 text-sm">
          {o.refund.status === 'REFUNDED'
            ? `Refunded: ${formatPrice(o.refund.amount)}.`
            : `Refund being processed: ${formatPrice(o.refund.amount)}.`}
        </p>
      )}

      <div className="mt-8 grid gap-8 md:grid-cols-[1fr_280px]">
        <section aria-labelledby="items-title">
          <h2 id="items-title" className="type-h3">Items</h2>
          <ul className="divide-y divide-line">
            {o.items.map((i) => (
              <li key={i.variantId} className="flex gap-4 py-4">
                <Link to={`/p/${i.slug}`} className="w-16 shrink-0 overflow-hidden rounded-xl bg-mist">
                  {i.image && (
                    <ResponsiveImage src={i.image} alt="" variants={i.imageVariants} sizes={SIZES.cartThumb} className="aspect-[4/5] w-full object-cover" />
                  )}
                </Link>
                <div className="min-w-0 flex-1 text-sm">
                  <Link to={`/p/${i.slug}`} className="font-medium hover:underline">{i.productName}</Link>
                  <p className="text-xs text-muted">Size: {i.variantLabel} · Qty {i.qty}</p>
                  <p className="text-xs text-muted">{formatPrice(i.price)} each</p>
                </div>
                <p className="text-sm font-semibold">{formatPrice(i.lineTotal)}</p>
              </li>
            ))}
          </ul>
          <dl className="mt-4 grid grid-cols-[1fr_auto] gap-y-1 rounded-card bg-mist p-5 text-sm">
            <dt>Subtotal</dt>
            <dd>{formatPrice(o.subtotal)}</dd>
            {o.discount > 0 && (
              <>
                <dt>Discount{o.couponCode && ` (${o.couponCode})`}</dt>
                <dd className="text-leaf-700">−{formatPrice(o.discount)}</dd>
              </>
            )}
            <dt>Delivery</dt>
            <dd>{o.deliveryFee === 0 ? 'Free' : formatPrice(o.deliveryFee)}</dd>
            {o.giftWrap && (
              <>
                <dt>Gift wrap</dt>
                <dd>{o.giftWrapFee === 0 ? 'Free' : formatPrice(o.giftWrapFee)}</dd>
              </>
            )}
            {!!o.creditDiscount && (
              <>
                <dt>Boon Credits ({o.creditsRedeemed})</dt>
                <dd className="text-leaf-700">−{formatPrice(o.creditDiscount)}</dd>
              </>
            )}
            <dt className="mt-2 font-semibold">Total</dt>
            <dd className="mt-2 font-semibold">{formatPrice(o.total)}</dd>
          </dl>
          {!!o.creditsEarned && <p className="mt-2 text-sm text-muted">You earned {o.creditsEarned} Boon Credits on this order.</p>}
        </section>
        <div className="grid h-fit gap-8">
          <section aria-labelledby="ship-title">
            <h2 id="ship-title" className="type-h3">Delivery address</h2>
            <address className="mt-2 text-sm not-italic text-muted">
              <span className="block font-semibold text-ink">{a.name}</span>
              {[a.line1, a.line2, a.landmark, a.city, `${a.state} ${a.pincode}`].filter(Boolean).join(', ')}
              <span className="block">{a.phone}</span>
            </address>
          </section>
          <section aria-labelledby="status-title">
            <h2 id="status-title" className="mb-3 type-h3">Status</h2>
            <OrderTimeline timeline={o.timeline} shipment={o.shipment} refund={o.refund} />
          </section>
        </div>
      </div>
    </div>
  )
}

export function OrderPage() {
  const { orderNo = '' } = useParams()
  const me = useMe()

  if (me.isPending) return <p aria-busy className="container-page py-20 text-center text-muted">Loading…</p>
  if (me.isError) return <p className="container-page py-20 text-center text-muted">Could not load your account. Please try again.</p>
  if (!me.data) {
    return (
      <div className="container-page py-14">
        <LoginForm />
      </div>
    )
  }
  return <OrderDetailView orderNo={orderNo} />
}
