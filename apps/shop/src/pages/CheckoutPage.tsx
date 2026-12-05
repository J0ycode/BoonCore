import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { LoginForm } from '../components/LoginForm.tsx'
import { ShieldIcon } from '../components/Icons.tsx'
import { PayNowButton } from '../components/PayNowButton.tsx'
import { PaymentPanel } from '../components/PaymentPanel.tsx'
import { ApiError, errorMessage, formatPrice, type CartItem, type Customer } from '../lib/api.ts'
import { freeDeliveryCopy, usePublicSettings } from '../lib/settings.ts'
import { deliveryEstimate } from '../lib/pincode.ts'
import {
  CREDIT_MIN_BILL,
  CREDIT_VALUE,
  fetchQuote,
  startCheckout,
  stockProblems,
  updateMe,
  type CheckoutStarted,
  type StockProblem,
} from '../lib/orders.ts'
import { launchDay, useLaunch } from '../lib/launch.ts'
import { useAddresses, useCart, useMe } from '../lib/shop.ts'
import { AddressForm } from './AccountPage.tsx'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const field = 'field mt-1'
function StockNotice({ problems, items }: { problems: StockProblem[]; items: CartItem[] }) {
  const name = (variantId: number) => {
    const item = items.find((i) => i.variantId === variantId)
    return item ? `${item.variant.product.name} (${item.variant.size})` : 'An item'
  }
  return (
    <div role="alert" className="rounded-card bg-berry-50 p-4 text-sm">
      <p className="font-semibold">Some items no longer have enough stock:</p>
      <ul className="mt-2 list-disc pl-5">
        {problems.map((p) => (
          <li key={p.variantId}>
            {name(p.variantId)}: {p.available === 0 ? 'sold out' : `only ${p.available} left`}
          </li>
        ))}
      </ul>
      <Link to="/cart" className="mt-3 inline-block font-semibold text-berry-700 underline">Update your cart</Link>
    </div>
  )
}

function payError(err: unknown) {
  if (err instanceof ApiError && err.status === 503) return 'Online payments are temporarily unavailable. Please try again later.'
  if (err instanceof ApiError && err.status === 502) return 'We could not reach the payment gateway, so your order was not placed. Please try again.'
  return errorMessage(err, 'Could not start payment. Please try again.')
}

function Checkout({ me }: { me: Customer }) {
  const { freeDeliveryThresholdPaise } = usePublicSettings()
  const id = useId()
  const qc = useQueryClient()
  const cart = useCart()
  const { list } = useAddresses(true)
  const [pickedId, setPickedId] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const [couponInput, setCouponInput] = useState('')
  const [coupon, setCoupon] = useState<string | undefined>(undefined)
  const [couponError, setCouponError] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [email, setEmail] = useState(me.email ?? '')
  const [paying, setPaying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [problems, setProblems] = useState<StockProblem[]>([])
  // Set when an order was created but the payment window failed to open; the cart is already empty server-side.
  const [unpaidOrderNo, setUnpaidOrderNo] = useState<string | null>(null)
  // The started payment shown in the inline Cashfree panel, with the total quoted when it began.
  const [payment, setPayment] = useState<{ started: CheckoutStarted; amount?: number } | null>(null)
  const [giftWrap, setGiftWrap] = useState(false)
  const [useBoonCredits, setUseBoonCredits] = useState(false)
  const [giftNote, setGiftNote] = useState('')

  // Masked addresses (phone + name sign-in) belong to the account owner and cannot be shipped to.
  const addresses = (list.data ?? []).filter((a) => !a.masked)
  const addressId =
    addresses.find((a) => a.id === pickedId)?.id ?? addresses.find((a) => a.isDefault)?.id ?? addresses[0]?.id ?? null
  // The quote is priced from the server cart, so refetch whenever its contents change.
  const cartKey = cart.items.map((i) => `${i.variantId}:${i.qty}`).join(',')

  const quote = useQuery({
    queryKey: ['quote', addressId, coupon ?? null, cartKey, giftWrap],
    queryFn: () => fetchQuote({ addressId: addressId!, couponCode: coupon, giftWrap }),
    enabled: addressId !== null && cart.items.length > 0,
    retry: false,
  })

  const applyCoupon = async (e: FormEvent) => {
    e.preventDefault()
    const code = couponInput.trim().toUpperCase()
    if (!code || addressId === null) return
    setCouponError(null)
    setApplying(true)
    try {
      const q = await fetchQuote({ addressId, couponCode: code, giftWrap })
      qc.setQueryData(['quote', addressId, code, cartKey, giftWrap], q)
      setCoupon(code)
    } catch (err) {
      setCouponError(errorMessage(err, 'Could not apply this coupon. Please try again.'))
    } finally {
      setApplying(false)
    }
  }

  const removeCoupon = () => {
    setCoupon(undefined)
    setCouponInput('')
    setCouponError(null)
  }

  const launch = useLaunch()
  const pay = async () => {
    if (addressId === null) return
    const trimmed = email.trim()
    if (trimmed && !EMAIL_RE.test(trimmed)) return setError('Enter a valid email address, or leave it blank.')
    setError(null)
    setProblems([])
    setPaying(true)
    try {
      if (trimmed !== (me.email ?? '')) {
        const { customer } = await updateMe({ email: trimmed || null })
        qc.setQueryData(['me'], customer)
      }
      const started = await startCheckout({
        addressId,
        couponCode: coupon,
        giftWrap,
        giftNote: giftWrap ? giftNote.trim() || undefined : undefined,
        useCredits: creditsUsed > 0,
      })
      setUnpaidOrderNo(started.orderNo)
      setPayment({ started, amount: quote.data && payTotal })
      setPaying(false)
    } catch (err) {
      const short = stockProblems(err)
      if (short.length > 0) setProblems(short)
      else setError(payError(err))
      setPaying(false)
    }
  }

  // Checked before the cart: the server cart is already empty once the order exists.
  if (payment) {
    const closePayment = () => {
      setError(`Payment was not completed. Your order ${payment.started.orderNo} is reserved, so you can pay for it now.`)
      setPayment(null)
    }
    return (
      <div className="container-page py-8 sm:py-10">
        <PaymentPanel key={payment.started.orderNo} started={payment.started} amount={payment.amount} onCancel={closePayment} />
      </div>
    )
  }

  if (cart.isPending || list.isPending) return <p aria-busy className="container-page py-20 text-center text-muted">Loading checkout…</p>
  if (cart.isError || list.isError) {
    return <p className="container-page py-20 text-center text-muted">Could not load checkout. Please refresh the page to try again.</p>
  }
  if (cart.items.length === 0) {
    return (
      <section className="container-page py-24 text-center">
        <h1 className="type-h1">Your cart is empty</h1>
        <Link to="/" className="btn-primary btn-lg mt-8">Start shopping</Link>
      </section>
    )
  }

  const q = quote.data
  // The server works out the credits again at checkout; this is the same rule for the preview.
  const creditsUsed = useBoonCredits ? (q?.credits?.usable ?? 0) : 0
  const payTotal = (q?.total ?? 0) - creditsUsed * CREDIT_VALUE
  const quoteProblems = stockProblems(quote.error)

  return (
    <div className="container-page py-8 sm:py-10">
      <h1 className="type-h1">Checkout</h1>
      <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_400px] lg:gap-12">
      <div className="grid h-fit gap-6">
        <section aria-labelledby="ship-title" className="card p-5 sm:p-6">
          <h2 id="ship-title" className="type-h3 flex items-center gap-3">
            <span aria-hidden className="grid size-7 place-items-center rounded-full bg-night text-sm text-white">1</span>
            Delivery address
          </h2>
          {addresses.length > 0 && (
            <fieldset className="mt-4 grid gap-3 sm:grid-cols-2">
              <legend className="sr-only">Choose a delivery address</legend>
              {addresses.map((a) => (
                <label
                  key={a.id}
                  className="flex cursor-pointer gap-3 rounded-xl border border-line p-4 text-sm transition-colors hover:border-ink/40 has-[:checked]:border-night has-[:checked]:bg-mist has-[:checked]:ring-1 has-[:checked]:ring-night has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-sky-700"
                >
                  <input
                    type="radio"
                    name={`${id}-address`}
                    checked={a.id === addressId}
                    onChange={() => setPickedId(a.id)}
                    className="mt-0.5 size-5 shrink-0 accent-night"
                  />
                  <span>
                    <span className="block font-semibold">{a.name}</span>
                    <span className="block text-muted">
                      {[a.line1, a.line2, a.landmark, a.city, `${a.state} ${a.pincode}`].filter(Boolean).join(', ')}
                    </span>
                    <span className="block text-muted">{a.phone}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {adding || addresses.length === 0 ? (
            <AddressForm
              onDone={(saved) => {
                if (saved) setPickedId(saved.id)
                setAdding(false)
              }}
            />
          ) : (
            <button type="button" onClick={() => setAdding(true)} className="btn-secondary mt-4">
              Add a new address
            </button>
          )}
        </section>

        <section aria-labelledby="contact-title" className="card p-5 sm:p-6">
          <h2 id="contact-title" className="type-h3 flex items-center gap-3">
            <span aria-hidden className="grid size-7 place-items-center rounded-full bg-night text-sm text-white">2</span>
            Order updates
          </h2>
          <label htmlFor={`${id}-email`} className="label mt-4">Email for order confirmation (optional)</label>
          <input
            id={`${id}-email`}
            type="email"
            className={field}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            maxLength={254}
          />
          <p className="mt-2 text-sm text-muted">We'll also send order updates on WhatsApp to {me.phone ?? 'the delivery phone number'}.</p>
        </section>
      </div>

      <aside aria-labelledby="summary-title" className="card h-fit p-5 shadow-soft sm:p-6 lg:sticky lg:top-36">
        <h2 id="summary-title" className="type-h3">Order summary</h2>

        <form onSubmit={applyCoupon} className="mt-4" noValidate>
          <label htmlFor={`${id}-coupon`} className="label">Coupon code</label>
          {coupon ? (
            <p className="flex min-h-11 items-center justify-between rounded-xl border border-dashed border-leaf-700 bg-leaf-50 px-4 text-sm">
              <span>
                <strong>{coupon}</strong> applied{quote.data?.coupon?.type === 'FREE_SHIPPING' && ': free delivery'}
              </span>
              <button type="button" onClick={removeCoupon} className="min-h-11 font-medium text-berry-700 underline underline-offset-4">
                Remove<span className="sr-only"> coupon {coupon}</span>
              </button>
            </p>
          ) : (
            <div className="flex gap-2">
              <input
                id={`${id}-coupon`}
                className={`${field} mt-0 bg-white uppercase`}
                value={couponInput}
                onChange={(e) => setCouponInput(e.target.value)}
                maxLength={40}
                autoComplete="off"
                aria-describedby={`${id}-coupon-error`}
              />
              <button type="submit" disabled={applying || !couponInput.trim() || addressId === null} className="btn-secondary shrink-0">
                {applying ? 'Applying…' : 'Apply'}
              </button>
            </div>
          )}
          <p id={`${id}-coupon-error`} role="alert" className="mt-1 text-sm text-berry-700">{couponError}</p>
        </form>

        <div aria-live="polite" className="mt-2">
          {addressId === null ? (
            <p className="text-sm text-muted">Add a delivery address to see your total.</p>
          ) : quote.isPending ? (
            <p aria-busy className="text-sm text-muted">Calculating your total…</p>
          ) : quoteProblems.length > 0 ? (
            <StockNotice problems={quoteProblems} items={cart.items} />
          ) : quote.isError ? (
            <div role="alert" className="text-sm text-berry-700">
              <p>{errorMessage(quote.error, 'Could not calculate your total. Please try again.')}</p>
              {coupon && (
                <button type="button" onClick={removeCoupon} className="mt-1 font-medium underline">Remove coupon</button>
              )}
            </div>
          ) : q ? (
            <>
              <ul className="divide-y divide-line text-sm">
                {q.items.map((i) => (
                  <li key={i.variantId} className="flex justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className="line-clamp-1">{i.productName}</span>
                      <span className="text-xs text-muted">{i.variantLabel} · Qty {i.qty}</span>
                    </span>
                    <span>{formatPrice(i.lineTotal)}</span>
                  </li>
                ))}
              </ul>
              <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-2 border-t border-line pt-4 text-sm">
                <dt>Subtotal</dt>
                <dd>{formatPrice(q.subtotal)}</dd>
                {q.discount > 0 && (
                  <>
                    <dt>Discount{q.coupon && ` (${q.coupon.code})`}</dt>
                    <dd className="text-leaf-700">−{formatPrice(q.discount)}</dd>
                  </>
                )}
                <dt>Delivery{q.coupon?.type === 'FREE_SHIPPING' && ` (${q.coupon.code})`}</dt>
                <dd className={q.coupon?.type === 'FREE_SHIPPING' ? 'text-leaf-700' : undefined}>
                  {q.deliveryFee === 0 ? 'Free' : formatPrice(q.deliveryFee)}
                </dd>
                {q.giftWrap && (
                  <>
                    <dt>Gift wrap</dt>
                    <dd>{q.giftWrapFee === 0 ? 'Free' : formatPrice(q.giftWrapFee)}</dd>
                  </>
                )}
                {creditsUsed > 0 && (
                  <>
                    <dt>Boon Credits ({creditsUsed})</dt>
                    <dd className="text-leaf-700">−{formatPrice(creditsUsed * CREDIT_VALUE)}</dd>
                  </>
                )}
                <dt className="mt-2 border-t border-line pt-3 text-lg font-semibold">Total</dt>
                <dd className="mt-2 border-t border-line pt-3 text-lg font-semibold">{formatPrice(payTotal)}</dd>
              </dl>
              {q.deliveryFee > 0 && <p className="mt-1 text-xs text-muted">{freeDeliveryCopy(freeDeliveryThresholdPaise)} after discounts.</p>}
              {q.deliveryDays.max > 0 && (
                <p className="mt-2 text-sm">
                  Estimated delivery: <span className="font-semibold">{deliveryEstimate(q.deliveryDays)}</span>
                </p>
              )}
              {!!q.credits && q.credits.balance > 0 && (
                <fieldset className="mt-4 border-t border-line pt-4">
                  <legend className="sr-only">Boon Credits</legend>
                  <p className="text-sm">
                    You have <span className="font-semibold">{q.credits.balance} Boon Credits</span> ({formatPrice(q.credits.balance * CREDIT_VALUE)}).
                  </p>
                  {q.credits.usable > 0 ? (
                    <label className="flex min-h-11 items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={useBoonCredits}
                        onChange={(e) => setUseBoonCredits(e.target.checked)}
                        className="size-4 accent-night"
                      />
                      Use Boon Credits: {q.credits.usable} for {formatPrice(q.credits.usable * CREDIT_VALUE)} off
                    </label>
                  ) : (
                    <p className="mt-1 text-xs text-muted">Boon Credits can be used on orders of {formatPrice(CREDIT_MIN_BILL)} or more.</p>
                  )}
                </fieldset>
              )}
              <fieldset className="mt-4 border-t border-line pt-4">
                <legend className="sr-only">Gift wrap</legend>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" checked={giftWrap} onChange={(e) => setGiftWrap(e.target.checked)} className="size-4 accent-night" />
                  Gift wrap this order ({q.giftWrapPrice === 0 ? 'free' : formatPrice(q.giftWrapPrice)})
                </label>
                {giftWrap && (
                  <div className="mt-2">
                    <label htmlFor="gift-note" className="text-sm font-medium">Gift note (optional)</label>
                    <textarea
                      id="gift-note"
                      value={giftNote}
                      onChange={(e) => setGiftNote(e.target.value)}
                      maxLength={300}
                      rows={3}
                      className="field mt-1"
                    />
                    <p className="mt-1 text-xs text-muted">Printed on the slip in the parcel. Prices are never shown on it.</p>
                  </div>
                )}
              </fieldset>
            </>
          ) : null}
        </div>

        {problems.length > 0 && (
          <div className="mt-4">
            <StockNotice problems={problems} items={cart.items} />
          </div>
        )}
        <p role="alert" className="mt-3 text-sm text-berry-700">{error}</p>
        {unpaidOrderNo ? (
          <div className="mt-2">
            <PayNowButton
              orderNo={unpaidOrderNo}
              className="btn-primary btn-lg w-full"
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={pay}
            disabled={!launch.open || !q || quote.isFetching || paying || adding}
            className="mt-2 btn-primary btn-lg w-full"
          >
            {!launch.open ? `Ordering opens ${launchDay(launch.launchAt)}` : paying ? 'Opening payment…' : q ? `Pay ${formatPrice(payTotal)}` : 'Pay'}
          </button>
        )}
        <p className="mt-3 flex items-center justify-center gap-2 text-sm text-muted">
          <ShieldIcon width={18} height={18} className="shrink-0 text-indigo" />
          Secure payment by Cashfree
        </p>
      </aside>
      </div>
    </div>
  )
}

export function CheckoutPage() {
  const me = useMe()
  if (me.isPending) return <p aria-busy className="container-page py-20 text-center text-muted">Loading…</p>
  if (me.isError) return <p className="container-page py-20 text-center text-muted">Could not load your account. Please refresh the page to try again.</p>
  if (!me.data) {
    return (
      <div className="container-page py-14">
        <p className="mb-8 text-center text-muted">Log in to check out. Your cart will be saved to your account.</p>
        <LoginForm />
      </div>
    )
  }
  return <Checkout me={me.data} />
}
