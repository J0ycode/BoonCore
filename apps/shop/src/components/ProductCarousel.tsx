import { Link } from 'react-router'
import { useProducts } from '../lib/api.ts'
import { ChevronIcon } from './Icons.tsx'
import { ProductCard, ProductCardSkeleton } from './ProductCard.tsx'

/** Horizontally scrolling row of products from one collection. */
export function ProductCarousel({ title, collection, limit = 12 }: { title: string; collection: string; limit?: number }) {
  const { data, isPending, isError } = useProducts({ collection, limit: String(limit), sort: 'newest' })
  if (isError || data?.items.length === 0) return null

  return (
    <section className="container-page py-10 sm:py-14" aria-labelledby={`row-${collection}`}>
      <div className="flex items-end justify-between gap-4">
        <h2 id={`row-${collection}`} className="type-h2">
          {title}
        </h2>
        <Link
          to={`/collections/${collection}`}
          className="inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-semibold underline decoration-ink/30 underline-offset-4 hover:decoration-ink"
        >
          View all
          <ChevronIcon width={16} height={16} />
        </Link>
      </div>
      <ul className="-mx-4 mt-6 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:scroll-px-6 sm:gap-6 sm:px-6 lg:-mx-8 lg:scroll-px-8 lg:px-8 [scrollbar-width:thin]">
        {isPending
          ? Array.from({ length: 5 }, (_, i) => (
              <li key={i} className="w-[46%] shrink-0 sm:w-[30%] lg:w-[calc((100%-6rem)/5)]">
                <ProductCardSkeleton />
              </li>
            ))
          : data.items.map((p) => (
              <li key={p.id} className="w-[46%] shrink-0 snap-start sm:w-[30%] lg:w-[calc((100%-6rem)/5)]">
                <ProductCard product={p} />
              </li>
            ))}
      </ul>
    </section>
  )
}
