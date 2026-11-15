import { useState } from 'react'
import { errorMessage, type WishlistProduct } from '../lib/api.ts'
import { useWishlist } from '../lib/shop.ts'
import { HeartIcon } from './Icons.tsx'

export function WishlistButton({ product, className = '' }: { product: WishlistProduct; className?: string }) {
  const wishlist = useWishlist()
  const [error, setError] = useState<string | null>(null)
  const on = wishlist.has(product.id)

  const toggle = () => {
    setError(null)
    wishlist.toggle({ productId: product.id, product }).catch((err: unknown) => setError(errorMessage(err)))
  }

  return (
    <>
      <button
        type="button"
        onClick={toggle}
        aria-pressed={on}
        aria-label={on ? `Remove ${product.name} from wishlist` : `Add ${product.name} to wishlist`}
        title={error ?? undefined}
        className={`grid size-11 place-items-center rounded-full bg-white/95 shadow-soft transition-colors hover:bg-white ${on ? 'text-berry-700' : 'text-ink'} ${className}`}
      >
        <HeartIcon width={20} height={20} fill={on ? 'currentColor' : 'none'} />
      </button>
      {error && <span role="alert" className="sr-only">{error}</span>}
    </>
  )
}
