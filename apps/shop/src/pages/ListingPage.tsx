import { useState, type ReactNode } from 'react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router'
import { ChevronIcon, CloseIcon } from '../components/Icons.tsx'
import { ProductCard, ProductCardSkeleton } from '../components/ProductCard.tsx'
import { ApiError, ageLabels, genderLabels, useCategories, useCollections, useProducts } from '../lib/api.ts'
import { apiParams, type ListingMode } from '../lib/listing.ts'
import { NotFoundPage } from './NotFoundPage.tsx'

type Mode = ListingMode

const sorts = [
  ['featured', 'Featured'],
  ['newest', 'Newest'],
  ['price-asc', 'Price: low to high'],
  ['price-desc', 'Price: high to low'],
] as const

/** Page numbers to show: first, last and a window around the current page; null marks a gap. */
function pageList(page: number, count: number): (number | null)[] {
  const out: (number | null)[] = []
  for (let n = 1; n <= count; n++) {
    if (n === 1 || n === count || Math.abs(n - page) <= 1) out.push(n)
    else if (out[out.length - 1] !== null) out.push(null)
  }
  return out
}

function FilterGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="border-b border-line py-5 first:pt-0">
      <legend className="mb-2 text-sm font-semibold">{title}</legend>
      <div className="grid">{children}</div>
    </fieldset>
  )
}

function FilterOption(props: { type: 'checkbox' | 'radio'; name: string; label: string; count: number; checked: boolean; onChange: () => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-base lg:min-h-9 lg:text-sm">
      <input type={props.type} name={props.name} className="size-5 shrink-0 accent-night lg:size-4" checked={props.checked} onChange={props.onChange} />
      <span className="flex-1">{props.label}</span>
      <span className="text-xs text-muted">{props.count}</span>
    </label>
  )
}

const pageButton = 'grid size-11 place-items-center rounded-full text-sm font-medium transition-colors hover:bg-mist disabled:opacity-40'

export function ListingPage({ mode }: { mode: Mode }) {
  const { slug } = useParams()
  const [url, setUrl] = useSearchParams()
  const [showFilters, setShowFilters] = useState(false)
  const { data: categories = [], isPending: categoriesPending } = useCategories()
  const { data: collections = [] } = useCollections()
  const query = useProducts(apiParams(mode, slug, url))
  const { data, isPending, isError, error, isPlaceholderData } = query

  const term = url.get('q')?.trim() ?? ''
  const multi = (key: string) => url.get(key)?.split(',').filter(Boolean) ?? []

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(url)
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    if (!('page' in changes)) next.delete('page')
    setUrl(next, { preventScrollReset: true })
  }
  const toggle = (key: string, value: string) => {
    const current = multi(key)
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value]
    update({ [key]: next.join(',') || null })
  }
  const goToPage = (n: number) => {
    update({ page: n <= 1 ? null : String(n) })
    window.scrollTo({ top: 0 })
  }
  const clearFilters = () => update({ age: null, gender: null, price: null })

  if (mode === 'search' && !term) {
    return (
      <div className="container-page py-20 text-center">
        <h1 className="type-h1">Search Boon Baby</h1>
        <p className="mt-3 text-muted">Type a product name in the search bar above.</p>
      </div>
    )
  }
  if (isError && error instanceof ApiError && error.status === 404) return <NotFoundPage />
  // An old store category URL resolves to the website category it is mapped to: show that page's URL.
  if (mode === 'category' && data?.category && data.category.slug !== slug) {
    return <Navigate replace to={`/c/${encodeURIComponent(data.category.slug)}${url.size ? `?${url}` : ''}`} />
  }

  // Category context: top-level shows its children, a subcategory shows its siblings.
  const top = categories.find((c) => c.slug === slug || c.children.some((s) => s.slug === slug))
  const facets = data?.facets
  const title =
    mode === 'category'
      ? (data?.category?.name ?? '')
      : mode === 'collection'
        ? (collections.find((c) => c.slug === slug)?.name ?? '')
        : `Results for “${term}”`

  const activeCount = multi('age').length + multi('gender').length + (url.get('price') ? 1 : 0)
  const price = url.get('price')
  const chips = [
    ...multi('age').map((v) => ({ key: 'age', value: v, label: ageLabels[v as keyof typeof ageLabels] ?? v })),
    ...multi('gender').map((v) => ({ key: 'gender', value: v, label: genderLabels[v as keyof typeof genderLabels] ?? v })),
    ...(price ? [{ key: 'price', value: price, label: facets?.price.find((o) => o.key === price)?.label ?? 'Price' }] : []),
  ]
  const countText = data ? `${data.total} ${data.total === 1 ? 'product' : 'products'}` : ' '

  const filters = (
    <div>
      {facets && facets.age.length > 1 && (
        <FilterGroup title="Age">
          {facets.age.map((o) => (
            <FilterOption key={o.value} type="checkbox" name="age" label={ageLabels[o.value]} count={o.count} checked={multi('age').includes(o.value)} onChange={() => toggle('age', o.value)} />
          ))}
        </FilterGroup>
      )}
      {facets && facets.gender.length > 0 && (
        <FilterGroup title="Gender">
          {facets.gender.map((o) => (
            <FilterOption key={o.value} type="checkbox" name="gender" label={genderLabels[o.value]} count={o.count} checked={multi('gender').includes(o.value)} onChange={() => toggle('gender', o.value)} />
          ))}
        </FilterGroup>
      )}
      {facets && facets.price.length > 1 && (
        <FilterGroup title="Price">
          {facets.price.map((o) => (
            <FilterOption key={o.key} type="radio" name="price" label={o.label} count={o.count} checked={price === o.key} onChange={() => update({ price: o.key })} />
          ))}
        </FilterGroup>
      )}
      {activeCount > 0 && (
        <button type="button" onClick={clearFilters} className="link mt-4 min-h-11 text-sm">
          Clear all filters
        </button>
      )}
    </div>
  )

  return (
    <>
      <div className="page-header">
        <div className="container-page py-6 sm:py-8">
          <nav aria-label="Breadcrumb" className="text-sm text-muted">
            <ol className="flex flex-wrap items-center gap-1.5">
              <li><Link to="/" className="hover:text-ink hover:underline">Home</Link></li>
              {data?.category?.parent && (
                <li>/ <Link to={`/c/${data.category.parent.slug}`} className="hover:text-ink hover:underline">{data.category.parent.name}</Link></li>
              )}
              {title && <li aria-current="page" className="text-ink">/ {title}</li>}
            </ol>
          </nav>
          <h1 className="type-h1 mt-2">{title || ' '}</h1>

          {/* Row of chip-sized placeholders while the category tree loads, so the products below do not jump when the chips arrive. */}
          {mode === 'category' && categoriesPending && (
            <ul aria-hidden className="-mx-4 mt-5 flex gap-2 overflow-hidden px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
              {Array.from({ length: 4 }, (_, i) => (
                <li key={i} className="h-11 w-24 shrink-0 animate-pulse rounded-pill bg-mist" />
              ))}
            </ul>
          )}
          {mode === 'category' && top && top.children.length > 0 && (
            <ul className="-mx-4 mt-5 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-wrap lg:px-0">
              {[{ slug: top.slug, name: 'All' }, ...top.children].map((c) => (
                <li key={c.slug} className="shrink-0">
                  <Link to={`/c/${c.slug}`} aria-current={c.slug === slug ? 'page' : undefined} className={`chip ${c.slug === slug ? 'chip-on' : ''}`}>
                    {c.name}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="container-page py-6 lg:py-8">
        <div className="grid gap-8 lg:grid-cols-[240px_1fr] lg:gap-10">
          <aside className="hidden lg:block" aria-label="Filters">
            <p className="eyebrow mb-4 text-ink">Filter by</p>
            {filters}
          </aside>

          {showFilters && (
            <div
              className="fixed inset-0 z-40 lg:hidden"
              role="dialog"
              aria-modal="true"
              aria-label="Filters"
              onKeyDown={(e) => e.key === 'Escape' && setShowFilters(false)}
            >
              <button type="button" aria-label="Close filters" className="absolute inset-0 bg-night/50" onClick={() => setShowFilters(false)} />
              <div className="absolute inset-x-0 bottom-0 flex max-h-[85vh] flex-col rounded-t-card bg-white shadow-lift">
                <div className="flex items-center justify-between border-b border-line py-2 pl-5 pr-3">
                  <h2 className="type-h3">Filters</h2>
                  <button type="button" onClick={() => setShowFilters(false)} aria-label="Close filters" className="grid size-11 place-items-center rounded-full hover:bg-mist">
                    <CloseIcon />
                  </button>
                </div>
                <div className="overflow-y-auto px-5 py-4">{filters}</div>
                <div className="border-t border-line p-4">
                  <button type="button" onClick={() => setShowFilters(false)} className="btn-primary btn-lg w-full">
                    Show {data?.total ?? ''} products
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button type="button" onClick={() => setShowFilters(true)} className="btn-secondary px-5 lg:hidden">
                Filters{activeCount > 0 && ` (${activeCount})`}
              </button>
              <p className="order-last w-full text-sm text-muted sm:order-none sm:w-auto" aria-live="polite">
                {countText}
              </p>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={url.get('inStock') === '1'}
                  onChange={(e) => update({ inStock: e.target.checked ? '1' : null })}
                  className="size-4 accent-night"
                />
                In stock only
              </label>
              <label className="flex items-center gap-2 text-sm">
                <span className="text-muted">Sort by</span>
                <select
                  value={url.get('sort') ?? 'featured'}
                  onChange={(e) => update({ sort: e.target.value === 'featured' ? null : e.target.value })}
                  className="field w-auto rounded-pill pr-8 text-sm"
                >
                  {sorts.map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
            </div>

            {chips.length > 0 && (
              <ul aria-label="Active filters" className="mt-4 flex flex-wrap items-center gap-2">
                {chips.map((c) => (
                  <li key={`${c.key}-${c.value}`}>
                    <button
                      type="button"
                      onClick={() => (c.key === 'price' ? update({ price: null }) : toggle(c.key, c.value))}
                      aria-label={`Remove filter ${c.label}`}
                      className="chip bg-mist pr-3"
                    >
                      {c.label}
                      <CloseIcon width={14} height={14} />
                    </button>
                  </li>
                ))}
                <li>
                  <button type="button" onClick={clearFilters} className="link inline-flex min-h-11 items-center px-2 text-sm">
                    Clear all
                  </button>
                </li>
              </ul>
            )}

            <div className={`mt-6 ${isPlaceholderData ? 'opacity-60 transition-opacity' : ''}`}>
              {isError ? (
                <div className="rounded-card bg-mist px-6 py-16 text-center">
                  <p className="type-h3">Could not load products</p>
                  <p className="mt-1 text-sm text-muted">Please check your connection and try again.</p>
                  <button type="button" onClick={() => query.refetch()} className="btn-secondary mt-6">
                    Try again
                  </button>
                </div>
              ) : isPending ? (
                <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 xl:grid-cols-4">
                  {Array.from({ length: 8 }, (_, i) => <li key={i}><ProductCardSkeleton /></li>)}
                </ul>
              ) : data.items.length === 0 ? (
                <div className="rounded-card bg-mist px-6 py-16 text-center">
                  <p className="type-h3">No products match</p>
                  <p className="mt-1 text-sm text-muted">Try removing a filter or searching for something else.</p>
                  {activeCount > 0 && (
                    <button type="button" onClick={clearFilters} className="btn-secondary mt-6">
                      Clear filters
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 sm:gap-y-10 xl:grid-cols-4">
                    {/* The first row (2 cards on phones) is above the fold; those images load first. */}
                    {data.items.map((p, i) => <li key={p.id}><ProductCard product={p} priority={i < 2} /></li>)}
                  </ul>
                  {data.pageCount > 1 && (
                    <nav aria-label="Pagination" className="mt-12 flex items-center justify-center gap-1 sm:gap-2">
                      <button type="button" disabled={data.page <= 1} aria-label="Previous page" onClick={() => goToPage(data.page - 1)} className={`${pageButton} border border-line`}>
                        <ChevronIcon width={18} height={18} className="rotate-180" />
                      </button>
                      {pageList(data.page, data.pageCount).map((n, i) =>
                        n === null ? (
                          <span key={`gap-${i}`} aria-hidden className="px-1 text-muted">…</span>
                        ) : (
                          <button
                            key={n}
                            type="button"
                            aria-current={n === data.page ? 'page' : undefined}
                            onClick={() => goToPage(n)}
                            className={`${pageButton} ${n === data.page ? 'bg-night text-white hover:bg-night' : ''}`}
                          >
                            {n}
                          </button>
                        ),
                      )}
                      <button type="button" disabled={data.page >= data.pageCount} aria-label="Next page" onClick={() => goToPage(data.page + 1)} className={`${pageButton} border border-line`}>
                        <ChevronIcon width={18} height={18} />
                      </button>
                    </nav>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
