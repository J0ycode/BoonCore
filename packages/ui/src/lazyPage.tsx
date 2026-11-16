import { lazy, type ComponentType } from 'react'
import { Skeleton } from './States.tsx'
import type { ShellNavItem, ShellNavSection } from './nav.ts'

export type LazyPage = ComponentType & { preload: () => Promise<unknown> }

/**
 * A route page in its own chunk. `preload` starts the download early (nav hover, focus or touch)
 * and is shared with the render, so the chunk is fetched once.
 */
export function lazyPage<M extends Record<string, unknown>>(load: () => Promise<M>, name: keyof M & string): LazyPage {
  let pending: Promise<M> | undefined
  const preload = () => {
    pending ??= load().catch((err: unknown) => {
      // A failed download (offline, new deploy) may be retried on the next attempt.
      pending = undefined
      throw err
    })
    return pending
  }
  const Page = lazy(() => preload().then((m) => ({ default: m[name] as ComponentType })))
  return Object.assign(Page, { preload })
}

/** Attaches each nav item's chunk preloader, matched on the item's path (query ignored). */
export function withPrefetch(sections: ShellNavSection[], preloads: Record<string, () => unknown>): ShellNavSection[] {
  const attach = (item: ShellNavItem): ShellNavItem => {
    const preload = preloads[item.to.split('?')[0]]
    return preload ? { ...item, prefetch: preload } : item
  }
  return sections.map((s) => ({ ...s, items: s.items.map(attach) }))
}

/** Suspense fallback while a page chunk loads: a title bar and a card of rows, sized like a real page. */
export function PageSkeleton() {
  return (
    <div role="status" aria-label="Loading page" className="mx-auto w-full max-w-6xl">
      <Skeleton className="mb-2 h-7 w-48" />
      <Skeleton className="mb-6 h-4 w-72 max-w-full" />
      <div className="space-y-3 rounded-card border border-line bg-surface p-card shadow-card">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className={`h-4 ${i % 2 ? 'w-2/3' : 'w-full'}`} />
        ))}
      </div>
    </div>
  )
}
