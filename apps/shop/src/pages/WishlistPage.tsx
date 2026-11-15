import { Link } from 'react-router'
import { PageHeader } from '../components/PageHeader.tsx'
import { ResponsiveImage } from '../components/ResponsiveImage.tsx'
import { WishlistButton } from '../components/WishlistButton.tsx'
import { formatPrice } from '../lib/api.ts'
import { SIZES } from '../lib/images.ts'
import { useWishlist } from '../lib/shop.ts'

export function WishlistPage() {
  const wishlist = useWishlist()

  if (wishlist.isPending) return <p aria-busy className="container-page py-20 text-center text-muted">Loading your wishlist…</p>
  if (wishlist.isError) return <p className="container-page py-20 text-center text-muted">Could not load your wishlist. Please try again.</p>

  if (wishlist.items.length === 0) {
    return (
      <section className="container-page py-24 text-center">
        <h1 className="type-h1">Your wishlist is empty</h1>
        <p className="mt-3 text-muted">Tap the heart on any product to save it here.</p>
        <Link to="/" className="btn-primary btn-lg mt-8">
          Start shopping
        </Link>
      </section>
    )
  }

  return (
    <>
      <PageHeader
        title="Wishlist"
        subtitle={`${wishlist.items.length} saved ${wishlist.items.length === 1 ? 'item' : 'items'}`}
      />
      <div className="container-page py-8 sm:py-10">
      <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-5">
        {wishlist.items.map(({ productId, product }) => (
          <li key={productId} className="relative">
            <Link to={`/p/${product.slug}`} className="group block rounded-card focus-visible:outline-offset-4">
              <div className="aspect-[4/5] overflow-hidden rounded-card bg-mist">
                {product.image ? (
                  <ResponsiveImage
                    src={product.image}
                    alt=""
                    variants={product.imageVariants}
                    sizes={SIZES.wishlist}
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                  />
                ) : (
                  <img src="/brand/icon.png" alt="" className="mx-auto h-full w-1/3 object-contain opacity-20" />
                )}
              </div>
              <h2 className="mt-3 line-clamp-2 min-h-[2.75rem] text-sm font-medium leading-snug group-hover:underline sm:text-[15px]">{product.name}</h2>
              <p className="mt-1 flex items-baseline gap-2 text-sm">
                <span className="text-base font-semibold">{formatPrice(product.price)}</span>
                {product.mrp > product.price && (
                  <span className="text-muted line-through">
                    <span className="sr-only">MRP </span>
                    {formatPrice(product.mrp)}
                  </span>
                )}
              </p>
            </Link>
            <WishlistButton product={product} className="absolute right-2 top-2" />
          </li>
        ))}
      </ul>
      </div>
    </>
  )
}
