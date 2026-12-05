import { useEffect, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { ChevronIcon, ShieldIcon, TruckIcon, WhatsAppIcon } from '../components/Icons.tsx'
import { NotifyMe } from '../components/NotifyMe.tsx'
import { ProductBadges } from '../components/ProductBadges.tsx'
import { launchDayShort, useLaunch } from '../lib/launch.ts'
import { ProductCard } from '../components/ProductCard.tsx'
import { ResponsiveImage } from '../components/ResponsiveImage.tsx'
import { Reviews } from '../components/Reviews.tsx'
import { RatingSummary } from '../components/Stars.tsx'
import { WishlistButton } from '../components/WishlistButton.tsx'
import { ApiError, errorMessage, formatPrice, useProduct, type ProductDetail } from '../lib/api.ts'
import { freeDeliveryCopy, usePublicSettings } from '../lib/settings.ts'
import { useCmsPages } from '../lib/cms.ts'
import { SIZES } from '../lib/images.ts'
import { recentlyViewed, rememberViewed, type ViewedProduct } from '../lib/recentlyViewed.ts'
import { useCart } from '../lib/shop.ts'
import { NotFoundPage } from './NotFoundPage.tsx'

function Gallery({ images }: { images: ProductDetail['images'] }) {
  const [active, setActive] = useState(0)
  if (images.length === 0) {
    return (
      <div className="grid aspect-[4/5] place-items-center rounded-card bg-mist">
        <img src="/brand/icon.png" alt="" className="w-1/4 opacity-20" />
      </div>
    )
  }
  const current = images[Math.min(active, images.length - 1)]

  return (
    <div className="grid gap-3 md:grid-cols-[80px_1fr] md:gap-4">
      {images.length > 1 && (
        <ul className="order-2 flex gap-2 overflow-x-auto pb-1 md:order-1 md:flex-col md:overflow-visible" aria-label="Product images">
          {images.map((img, i) => (
            <li key={img.id} className="shrink-0">
              <button
                type="button"
                onClick={() => setActive(i)}
                aria-label={`Show image ${i + 1}`}
                aria-current={i === active}
                className={`block w-16 overflow-hidden rounded-xl border-2 transition-colors md:w-full ${i === active ? 'border-night' : 'border-transparent hover:border-line'}`}
              >
                <ResponsiveImage
                  src={img.url}
                  alt=""
                  variants={img.variants}
                  width={img.width}
                  height={img.height}
                  sizes={SIZES.thumb}
                  className="aspect-[4/5] w-full object-cover"
                />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={`order-1 overflow-hidden rounded-card bg-mist md:order-2 ${images.length > 1 ? '' : 'md:col-span-2'}`}>
        <ResponsiveImage
          src={current.url}
          alt={current.alt}
          variants={current.variants}
          width={current.width}
          height={current.height}
          sizes={SIZES.gallery}
          priority
          className="aspect-[4/5] w-full object-cover"
        />
      </div>
    </div>
  )
}

function Accordion({ title, open = false, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group border-b border-line">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 font-semibold [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronIcon width={18} height={18} aria-hidden className="shrink-0 rotate-90 transition-transform group-open:-rotate-90" />
      </summary>
      <div className="pb-5 text-sm leading-relaxed text-muted">{children}</div>
    </details>
  )
}

const policySlug = /return|refund|exchange|shipping|delivery/

/** Opens WhatsApp (app or web) with the product name and link ready to send. */
const whatsAppShareUrl = (name: string, url: string) => `https://wa.me/?text=${encodeURIComponent(`${name}\n${url}`)}`

function RecentlyViewed({ items }: { items: ViewedProduct[] }) {
  if (items.length === 0) return null
  return (
    <section className="mt-16 sm:mt-20" aria-labelledby="recently-viewed">
      <h2 id="recently-viewed" className="type-h2">Recently viewed</h2>
      <ul className="-mx-4 mt-6 flex snap-x gap-4 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:gap-6 sm:px-6 lg:-mx-8 lg:px-8">
        {items.map((p) => (
          <li key={p.id} className="w-[46%] shrink-0 snap-start sm:w-[30%] lg:w-[calc((100%-6rem)/5)]">
            <ProductCard product={p} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function ProductView({ product }: { product: ProductDetail }) {
  const deliveryCopy = freeDeliveryCopy(usePublicSettings().freeDeliveryThresholdPaise)
  const firstAvailable = product.variants.find((v) => v.inStock) ?? product.variants[0]
  const [variantId, setVariantId] = useState(firstAvailable?.id)
  const variant = product.variants.find((v) => v.id === variantId) ?? firstAvailable
  const price = variant?.price ?? product.price
  const mrp = variant?.mrp ?? product.mrp
  const discount = variant?.discountPercent ?? product.discountPercent
  const soldOut = !product.variants.some((v) => v.inStock)
  const launch = useLaunch()
  const cartLabel = !launch.open ? `Launching ${launchDayShort(launch.launchAt)}` : null
  const { category } = product
  const cart = useCart()
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const image = product.images[0]?.url ?? null
  const { data: pages = [] } = useCmsPages()
  const policies = pages.filter((p) => policySlug.test(p.slug))
  // Read once per product: the list shown excludes this product and is as it was before this visit.
  const [viewed] = useState(() => recentlyViewed().filter((v) => v.id !== product.id))
  const shareUrl = typeof window === 'undefined' ? `/p/${product.slug}` : `${window.location.origin}/p/${product.slug}`

  // Syncs with localStorage (outside React): remember this product for the "Recently viewed" row.
  useEffect(() => {
    rememberViewed({
      id: product.id,
      slug: product.slug,
      name: product.name,
      price: product.price,
      mrp: product.mrp,
      gender: product.gender,
      image: product.images[0] ?? null,
      inStock: product.variants.some((v) => v.inStock),
      discountPercent: product.discountPercent,
    })
  }, [product])

  const addToCart = () => {
    if (!variant?.inStock) return
    setStatus(null)
    cart
      .add({
        id: variant.id,
        sku: variant.sku,
        size: variant.label,
        price: variant.price,
        mrp: variant.mrp,
        stock: null,
        product: { id: product.id, slug: product.slug, name: product.name, image },
      })
      .then(() => setStatus({ ok: true, text: `Added ${product.name} (${variant.label}) to your cart.` }))
      .catch((err: unknown) => setStatus({ ok: false, text: errorMessage(err, 'Could not add to cart. Please try again.') }))
  }

  return (
    <div className="container-page py-6 sm:py-8">
      <nav aria-label="Breadcrumb" className="text-sm text-muted">
        <ol className="flex flex-wrap gap-1.5">
          <li><Link to="/" className="hover:text-ink hover:underline">Home</Link></li>
          {category?.parent && (
            <li>/ <Link to={`/c/${category.parent.slug}`} className="hover:text-ink hover:underline">{category.parent.name}</Link></li>
          )}
          {category && (
            <li>/ <Link to={`/c/${category.slug}`} className="hover:text-ink hover:underline">{category.name}</Link></li>
          )}
        </ol>
      </nav>

      <div className="mt-6 grid gap-8 md:grid-cols-2 lg:grid-cols-[1.2fr_1fr] lg:gap-14">
        <Gallery images={product.images} />

        <div className="md:sticky md:top-36 md:self-start">
          <ProductBadges
            product={{ inStock: !soldOut, lowStock: product.lowStock, isNew: product.isNew, bestSeller: product.bestSeller, discountPercent: product.discountPercent }}
            className="mb-3"
          />
          <h1 className="type-h1 text-2xl leading-snug sm:text-3xl">{product.name}</h1>
          {product.reviewCount > 0 && (
            <a href="#reviews-title" className="mt-2 inline-flex min-h-11 items-center hover:underline">
              <RatingSummary avgRating={product.avgRating} reviewCount={product.reviewCount} />
            </a>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <span className="text-3xl font-semibold">{formatPrice(price)}</span>
            {mrp > price && (
              <>
                <span className="text-lg text-muted line-through">
                  <span className="sr-only">MRP </span>
                  {formatPrice(mrp)}
                </span>
                <span className="badge-deal px-3 py-1 text-sm">{discount}% off</span>
              </>
            )}
          </div>

          {product.variants.length > 1 || product.variants[0]?.label !== 'One Size' ? (
            <fieldset className="mt-8">
              <legend className="text-sm font-semibold">
                Size: <span className="font-normal text-muted">{variant?.label}</span>
              </legend>
              <div className="mt-3 flex flex-wrap gap-2">
                {product.variants.map((v) => (
                  <label
                    key={v.id}
                    className={`relative inline-flex min-h-11 min-w-14 items-center justify-center rounded-xl border px-4 text-sm font-medium transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-sky-700 ${
                      v.id === variant?.id ? 'border-night bg-night text-white' : 'border-line bg-white hover:border-ink'
                    } cursor-pointer ${v.inStock || v.id === variant?.id ? '' : 'border-dashed bg-mist text-muted line-through'}`}
                  >
                    <input
                      type="radio"
                      name="variant"
                      value={v.id}
                      checked={v.id === variant?.id}
                      onChange={() => setVariantId(v.id)}
                      className="sr-only"
                    />
                    {v.label}
                    {!v.inStock && <span className="sr-only"> (sold out)</span>}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}

          <p className="mt-5 flex items-center gap-2 text-sm font-medium" aria-live="polite">
            {!variant?.inStock ? (
              <span className="inline-flex items-center rounded-pill bg-mist px-2.5 py-0.5 text-xs font-semibold text-ink">
                Out of stock{soldOut ? '' : ' in this size'}
              </span>
            ) : variant.lowStock ? (
              <span className="inline-flex items-center rounded-pill bg-tangerine-700 px-2.5 py-0.5 text-xs font-semibold text-white">
                Low stock
              </span>
            ) : (
              <>
                <span aria-hidden className="size-2 rounded-full bg-leaf" />
                <span className="text-leaf-700">In stock</span>
              </>
            )}
          </p>

          <div className="mt-6 flex items-center gap-3">
            <button
              type="button"
              onClick={addToCart}
              disabled={Boolean(cartLabel) || !variant?.inStock || cart.isSaving}
              className="btn-primary btn-lg flex-1"
            >
              {cartLabel ?? (!variant?.inStock ? 'Out of stock' : cart.isSaving ? 'Adding…' : 'Add to cart')}
            </button>
            <WishlistButton
              product={{ id: product.id, slug: product.slug, name: product.name, price: product.price, mrp: product.mrp, image }}
              className="size-12 border border-line shadow-none"
            />
          </div>
          {variant && !variant.inStock && <NotifyMe key={variant.id} variantId={variant.id} sizeLabel={variant.label} />}
          <a
            href={whatsAppShareUrl(product.name, shareUrl)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-medium hover:underline"
          >
            <WhatsAppIcon width={20} height={20} aria-hidden className="text-leaf-700" />
            Share on WhatsApp
          </a>
          <p className="mt-3 min-h-5 text-sm" aria-live="polite">
            {status && (
              <span className={status.ok ? 'text-leaf-700' : 'text-berry-700'}>
                {status.text}{' '}
                {status.ok && <Link to="/cart" className="link">View cart</Link>}
              </span>
            )}
          </p>

          <ul className="mt-4 grid gap-3 rounded-card bg-mist p-5 text-sm">
            <li className="flex items-center gap-3">
              <TruckIcon width={20} height={20} className="shrink-0 text-indigo" />
              {deliveryCopy}
            </li>
            <li className="flex items-center gap-3">
              <ShieldIcon width={20} height={20} className="shrink-0 text-indigo" />
              Secure payments by Cashfree: UPI, cards and netbanking
            </li>
          </ul>

          <div className="mt-6 border-t border-line">
            {product.description.trim() && (
              <Accordion title="Product details" open>
                <p className="max-w-prose whitespace-pre-line">{product.description}</p>
                {variant && <p className="mt-3 text-xs">SKU: {variant.sku}</p>}
              </Accordion>
            )}
            <Accordion title="Delivery and returns">
              <p>{deliveryCopy}. We'll also send order updates on WhatsApp.</p>
              <p className="mt-2">
                Track any order from the <Link to="/track-order" className="link">order tracking page</Link>.
              </p>
              {policies.length > 0 && (
                <ul className="mt-2 grid gap-1">
                  {policies.map((p) => (
                    <li key={p.slug}>
                      <Link to={`/pages/${p.slug}`} className="link">{p.title}</Link>
                    </li>
                  ))}
                </ul>
              )}
            </Accordion>
          </div>
        </div>
      </div>

      {product.related.length > 0 && (
        <section className="mt-16 sm:mt-20" aria-labelledby="related">
          <h2 id="related" className="type-h2">You may also like</h2>
          <ul className="-mx-4 mt-6 flex snap-x gap-4 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:gap-6 sm:px-6 lg:-mx-8 lg:px-8">
            {product.related.map((p) => (
              <li key={p.id} className="w-[46%] shrink-0 snap-start sm:w-[30%] lg:w-[calc((100%-6rem)/5)]">
                <ProductCard product={p} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <RecentlyViewed items={viewed} />
      <Reviews slug={product.slug} />

      {/* Phones: price and add to cart stay in reach while scrolling. Leaves room for the WhatsApp chat button. */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white/95 py-3 pl-4 pr-20 shadow-lift backdrop-blur md:hidden print:hidden">
        <div className="flex items-center gap-3">
          <div className="min-w-0 text-sm">
            <p className="font-semibold">{formatPrice(price)}</p>
            {variant && <p className="truncate text-xs text-muted">Size {variant.label}</p>}
          </div>
          <button
            type="button"
            onClick={addToCart}
            disabled={Boolean(cartLabel) || !variant?.inStock || cart.isSaving}
            className="btn-primary flex-1"
          >
            {cartLabel ?? (!variant?.inStock ? 'Out of stock' : cart.isSaving ? 'Adding…' : 'Add to cart')}
          </button>
        </div>
      </div>
      <div aria-hidden className="h-20 md:hidden" />
    </div>
  )
}

export function ProductPage() {
  const { slug = '' } = useParams()
  const { data, isPending, isError, error, refetch } = useProduct(slug)

  if (isError) {
    if (error instanceof ApiError && error.status === 404) return <NotFoundPage />
    return (
      <div className="container-page py-20 text-center">
        <p className="type-h3">Could not load this product</p>
        <p className="mt-1 text-muted">Please check your connection and try again.</p>
        <button type="button" onClick={() => refetch()} className="btn-secondary mt-6">
          Try again
        </button>
      </div>
    )
  }
  if (isPending) {
    return (
      <div aria-busy className="container-page grid animate-pulse gap-10 py-14 md:grid-cols-2">
        <div className="aspect-[4/5] rounded-card bg-mist" />
        <div className="space-y-4">
          <div className="h-8 w-3/4 rounded bg-mist" />
          <div className="h-6 w-1/3 rounded bg-mist" />
          <div className="h-12 w-full rounded-pill bg-mist" />
        </div>
      </div>
    )
  }
  // key resets the selected variant/image when moving between products.
  return <ProductView key={data.id} product={data} />
}
