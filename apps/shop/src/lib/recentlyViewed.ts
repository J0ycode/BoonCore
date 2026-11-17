import type { ProductListItem } from './api.ts'

const KEY = 'boon:recently-viewed'
const MAX = 8

/** What a card needs. Prices are as seen at the time; the product page always shows the live price. */
export type ViewedProduct = Pick<ProductListItem, 'id' | 'slug' | 'name' | 'price' | 'mrp' | 'gender' | 'image' | 'inStock' | 'discountPercent'>

const isViewed = (v: unknown): v is ViewedProduct => {
  const o = v as Partial<ViewedProduct> | null
  return !!o && typeof o.id === 'number' && typeof o.slug === 'string' && typeof o.name === 'string' && typeof o.price === 'number'
}

export function recentlyViewed(): ViewedProduct[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter(isViewed).slice(0, MAX) : []
  } catch {
    return []
  }
}

/** Puts a product at the front of the list. Storage failures (private mode, full) are ignored. */
export function rememberViewed(p: ViewedProduct): ViewedProduct[] {
  const next = [p, ...recentlyViewed().filter((v) => v.id !== p.id)].slice(0, MAX)
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Not kept; the section simply stays empty.
  }
  return next
}
