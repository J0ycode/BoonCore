import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Skeleton } from '@boon/ui'
import { formatPaise } from '../../lib/format.ts'
import { fetchFavourites, type ProductHit } from '../../lib/pos.ts'

const chipClass = (on: boolean) =>
  `min-h-11 shrink-0 rounded-full border px-4 text-sm font-medium ${on ? 'border-night bg-night text-on-night' : 'border-line-strong bg-surface hover:border-night'}`

/** Owner-chosen favourites for this shop, filtered by category chips. Tapping adds one to the bill. */
export function QuickItems({ shopId, onAdd }: { shopId: number; onAdd: (hit: ProductHit) => void }) {
  const favourites = useQuery({ queryKey: ['pos', 'favourites', shopId], queryFn: () => fetchFavourites(shopId), staleTime: 60_000 })
  const [category, setCategory] = useState<string | null>(null)

  if (favourites.isPending) {
    return (
      <div className="grid grid-cols-4 gap-2 xl:grid-cols-6" aria-label="Loading quick items">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-16 w-full" />
        ))}
      </div>
    )
  }
  if (favourites.isError) {
    return (
      <p className="text-sm text-ink/60">
        Quick items could not load.{' '}
        <button type="button" onClick={() => favourites.refetch()} className="min-h-11 font-medium text-indigo underline">
          Retry
        </button>
      </p>
    )
  }
  const items = favourites.data
  if (items.length === 0) {
    return <p className="text-sm text-ink/60">No quick items yet. An owner can choose this shop’s favourite products in the ops app.</p>
  }
  const categories = [...new Set(items.map((i) => i.category))]
  const shown = category ? items.filter((i) => i.category === category) : items

  return (
    <section aria-label="Quick items" className="space-y-2">
      {categories.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Category">
          <button type="button" aria-pressed={category === null} onClick={() => setCategory(null)} className={chipClass(category === null)}>
            All
          </button>
          {categories.map((c) => (
            <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)} className={chipClass(category === c)}>
              {c}
            </button>
          ))}
        </div>
      )}
      <ul className="grid grid-cols-3 gap-2 lg:grid-cols-4 2xl:grid-cols-6">
        {shown.map((hit) => (
          <li key={hit.variantId}>
            <button
              type="button"
              onClick={() => onAdd(hit)}
              className="flex h-full min-h-16 w-full flex-col justify-between rounded-xl border border-line bg-surface p-2.5 text-left shadow-card hover:border-night"
            >
              <span className="line-clamp-2 text-sm leading-tight font-medium">
                {hit.productName} <span className="text-ink/60">· {hit.label}</span>
              </span>
              <span className="mt-1 flex items-baseline justify-between gap-1 text-xs">
                <span className="text-sm font-semibold tabular-nums">{formatPaise(hit.price)}</span>
                <span className={hit.quantity > 0 ? 'text-ink/60' : 'font-semibold text-critical'}>
                  {hit.quantity > 0 ? `${hit.quantity} left` : 'Out'}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
