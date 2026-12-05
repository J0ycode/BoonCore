import { useState } from 'react'
import { Link } from 'react-router'
import { ShieldIcon, TruckIcon } from '../components/Icons.tsx'
import { ResponsiveImage } from '../components/ResponsiveImage.tsx'
import { errorMessage, formatPrice, type CartItem } from '../lib/api.ts'
import { SIZES } from '../lib/images.ts'
import { launchDay, useLaunch } from '../lib/launch.ts'
import { useCart, useMe } from '../lib/shop.ts'
import { freeDeliveryCopy, freeDeliveryProgress, usePublicSettings } from '../lib/settings.ts'
import { MAX_QTY, cartSubtotal } from '../lib/store.ts'

const stepBtn = 'grid size-11 place-items-center rounded-full text-lg hover:bg-mist disabled:text-ink/25 disabled:hover:bg-transparent'

function CartLine({ item, onQty, busy }: { item: CartItem; onQty: (qty: number) => void; busy: boolean }) {
  const { variant } = item
  const max = Math.min(MAX_QTY, variant.stock ?? MAX_QTY)
  return (
    <li className="flex gap-4 py-6">
      <Link to={`/p/${variant.product.slug}`} className="w-20 shrink-0 overflow-hidden rounded-xl bg-mist sm:w-28">
        {variant.product.image && (
          <ResponsiveImage
            src={variant.product.image}
            alt=""
            variants={variant.product.imageVariants}
            sizes={SIZES.cartThumb}
            className="aspect-[4/5] w-full object-cover"
          />
        )}
      </Link>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Link to={`/p/${variant.product.slug}`} className="line-clamp-2 font-medium hover:underline">
          {variant.product.name}
        </Link>
        <p className="text-sm text-muted">Size: {variant.size}</p>
        <p className="text-sm">
          <span className="font-semibold">{formatPrice(variant.price)}</span>
          {variant.mrp > variant.price && (
            <span className="ml-2 text-xs text-muted line-through">
              <span className="sr-only">MRP </span>
              {formatPrice(variant.mrp)}
            </span>
          )}
        </p>
        <div className="mt-2 flex items-center gap-4">
          <div role="group" aria-label={`Quantity for ${variant.product.name}`} className="flex items-center rounded-pill border border-line-strong">
            <button type="button" className={stepBtn} aria-label="Decrease quantity" disabled={busy || item.qty <= 1} onClick={() => onQty(item.qty - 1)}>
              −
            </button>
            <span className="w-8 text-center text-sm" aria-live="polite">{item.qty}</span>
            <button type="button" className={stepBtn} aria-label="Increase quantity" disabled={busy || item.qty >= max} onClick={() => onQty(item.qty + 1)}>
              +
            </button>
          </div>
          <button type="button" disabled={busy} onClick={() => onQty(0)} className="min-h-11 text-sm font-medium text-muted underline underline-offset-4 hover:text-berry-700">
            Remove<span className="sr-only"> {variant.product.name}</span>
          </button>
        </div>
      </div>
      <p className="font-semibold">{formatPrice(variant.price * item.qty)}</p>
    </li>
  )
}

export function CartPage() {
  const cart = useCart()
  const { data: me } = useMe()
  const launch = useLaunch()
  const { freeDeliveryThresholdPaise } = usePublicSettings()
  const [error, setError] = useState<string | null>(null)

  const changeQty = (variantId: number, qty: number) => {
    setError(null)
    cart.setQty(variantId, qty).catch((err: unknown) => setError(errorMessage(err, 'Could not update your cart. Please try again.')))
  }

  if (cart.isPending) return <p aria-busy className="container-page py-20 text-center text-muted">Loading your cart…</p>
  if (cart.isError) {
    return (
      <div className="container-page py-20 text-center">
        <p className="type-h3">Could not load your cart</p>
        <p className="mt-1 text-muted">Please refresh the page to try again.</p>
      </div>
    )
  }

  if (cart.items.length === 0) {
    return (
      <section className="container-page py-24 text-center">
        <h1 className="type-h1">Your cart is empty</h1>
        <p className="mx-auto mt-3 max-w-md text-muted">Browse new arrivals and everyday essentials for your little one.</p>
        <Link to="/" className="btn-primary btn-lg mt-8">
          Start shopping
        </Link>
      </section>
    )
  }

  const subtotal = cartSubtotal(cart.items)
  // Coupons are applied at checkout, so the cart knows no discount yet; the copy says the threshold is after discounts.
  const { remaining, progress } = freeDeliveryProgress(subtotal, 0, freeDeliveryThresholdPaise)
  const deliveryCopy = freeDeliveryCopy(freeDeliveryThresholdPaise)

  return (
    <div className="container-page py-8 sm:py-10">
      <h1 id="cart-title" className="type-h1">Your cart</h1>
      <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_380px] lg:gap-12">
        <section aria-labelledby="cart-title">
          <p role="alert" className="text-sm text-berry-700 empty:hidden">{error}</p>
          <ul className="divide-y divide-line border-y border-line">
            {cart.items.map((item) => (
              <CartLine key={item.variantId} item={item} busy={cart.isSaving} onQty={(qty) => changeQty(item.variantId, qty)} />
            ))}
          </ul>
          <Link to="/" className="link mt-6 inline-flex min-h-11 items-center text-sm">Continue shopping</Link>
        </section>
        <aside aria-label="Order summary" className="card h-fit p-6 shadow-soft lg:sticky lg:top-36">
          <h2 className="type-h3">Order summary</h2>
          <div className="mt-4 rounded-xl bg-leaf-50 p-4">
            <p className="text-sm" aria-live="polite">
              {remaining > 0 ? (
                <>Add <strong>{formatPrice(remaining)}</strong> more to get free delivery. {deliveryCopy} after discounts.</>
              ) : (
                <strong className="text-leaf-700">You get free delivery!</strong>
              )}
            </p>
            <div className="mt-2 h-2 overflow-hidden rounded-pill bg-white" aria-hidden>
              <div className="h-full w-full origin-left bg-leaf transition-transform" style={{ transform: `scaleX(${progress})` }} />
            </div>
          </div>
          <dl className="mt-5 flex justify-between border-t border-line pt-5 text-lg font-semibold">
            <dt>Subtotal</dt>
            <dd>{formatPrice(subtotal)}</dd>
          </dl>
          <p className="mt-1 text-sm text-muted">Delivery calculated at checkout.</p>
          {launch.open ? (
            <Link to="/checkout" className="btn-primary btn-lg mt-5 w-full">
              Proceed to checkout
            </Link>
          ) : (
            <button type="button" disabled className="btn-primary btn-lg mt-5 w-full">
              Checkout opens {launchDay(launch.launchAt)}
            </button>
          )}
          {!me && (
            <p className="mt-4 text-sm text-muted">
              <Link to="/account" className="link">Log in</Link> to save your cart to your account.
            </p>
          )}
          <ul className="mt-6 grid gap-3 border-t border-line pt-5 text-sm text-muted">
            <li className="flex items-center gap-3">
              <ShieldIcon width={20} height={20} className="shrink-0 text-indigo" /> Secure payments by Cashfree
            </li>
            <li className="flex items-center gap-3">
              <TruckIcon width={20} height={20} className="shrink-0 text-indigo" /> {deliveryCopy} after discounts
            </li>
          </ul>
        </aside>
      </div>
    </div>
  )
}
