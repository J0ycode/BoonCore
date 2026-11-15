import { Link } from 'react-router'
import { formatPrice, type ProductListItem } from '../lib/api.ts'
import { SIZES } from '../lib/images.ts'
import { ResponsiveImage } from './ResponsiveImage.tsx'
import { Stars } from './Stars.tsx'
import { WishlistButton } from './WishlistButton.tsx'

export function ProductCard({ product }: { product: ProductListItem }) {
  const { id, slug, name, price, mrp } = product
  return (
    <div className="group relative flex h-full flex-col">
      <Link to={`/p/${product.slug}`} className="flex flex-1 flex-col rounded-card focus-visible:outline-offset-4">
        <div className="relative aspect-[4/5] overflow-hidden rounded-card bg-mist">
          {product.image ? (
            <ResponsiveImage
              src={product.image.url}
              alt={product.image.alt}
              variants={product.image.variants}
              width={product.image.width}
              height={product.image.height}
              sizes={SIZES.card}
              className={`h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03] ${product.inStock ? '' : 'opacity-60'}`}
            />
          ) : (
            <img src="/brand/icon.png" alt="" className="mx-auto h-full w-1/3 object-contain opacity-20" />
          )}
          {product.discountPercent > 0 && product.inStock && (
            <span className="badge-deal absolute left-3 top-3">{product.discountPercent}% off</span>
          )}
          {!product.inStock && (
            <span className="absolute left-3 top-3 rounded-pill bg-white px-2.5 py-0.5 text-xs font-semibold text-ink shadow-soft">
              Sold out
            </span>
          )}
        </div>
        <h3 className="mt-3 line-clamp-2 min-h-[2.75rem] text-sm font-medium leading-snug text-ink group-hover:underline sm:text-[15px]">
          {product.name}
        </h3>
        <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="text-base font-semibold">{formatPrice(product.price)}</span>
          {product.mrp > product.price && (
            <span className="text-muted line-through">
              <span className="sr-only">MRP </span>
              {formatPrice(product.mrp)}
            </span>
          )}
        </p>
        {product.avgRating != null && !!product.reviewCount && (
          <span className="mt-1.5 flex items-center gap-1 text-xs text-muted">
            <Stars rating={product.avgRating} className="size-3.5" />({product.reviewCount})
          </span>
        )}
      </Link>
      <WishlistButton product={{ id, slug, name, price, mrp, image: product.image?.url ?? null }} className="absolute right-2 top-2" />
    </div>
  )
}

export function ProductCardSkeleton() {
  return (
    <div aria-hidden className="animate-pulse">
      <div className="aspect-[4/5] rounded-card bg-mist" />
      <div className="mt-3 h-4 w-3/4 rounded bg-mist" />
      <div className="mt-2 h-4 w-1/3 rounded bg-mist" />
    </div>
  )
}
