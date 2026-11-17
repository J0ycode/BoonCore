export type ListingMode = 'category' | 'collection' | 'search'

/** Translate the listing page URL into the API query. */
export function apiParams(mode: ListingMode, slug: string | undefined, url: URLSearchParams) {
  const p = new URLSearchParams()
  if (mode === 'category' && slug) p.set('category', slug)
  if (mode === 'collection' && slug) p.set('collection', slug)
  if (mode === 'search') p.set('q', url.get('q') ?? '')
  for (const key of ['age', 'gender', 'price', 'sort', 'page', 'inStock']) {
    const v = url.get(key)
    if (v) p.set(key, v)
  }
  return p
}
