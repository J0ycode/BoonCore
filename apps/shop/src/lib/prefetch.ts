import type { QueryClient } from '@tanstack/react-query'
import { productQuery } from './api.ts'

const PRODUCT_PATH = /^\/p\/([^/?#]+)$/

/** Product slug for a same-origin /p/:slug link, else null. */
export function productSlugFromHref(href: string, origin: string): string | null {
  try {
    const url = new URL(href, origin)
    if (url.origin !== origin) return null
    const m = PRODUCT_PATH.exec(url.pathname)
    return m ? decodeURIComponent(m[1]) : null
  } catch {
    return null
  }
}

/** Loads the product page chunk and the product's data into the query cache. Both are de-duplicated. */
export function prefetchProduct(qc: QueryClient, slug: string) {
  void import('../pages/ProductPage.tsx')
  void qc.prefetchQuery(productQuery(slug))
}

/**
 * Warms the product page chunk and its data when a product link is hovered or touched, so the click
 * renders immediately. Delegated on document, so every product link (cards, search, cart) is covered.
 */
export function listenForProductPrefetch(qc: QueryClient): () => void {
  const warm = (e: Event) => {
    const link = e.target instanceof Element ? e.target.closest('a[href]') : null
    if (!(link instanceof HTMLAnchorElement)) return
    const slug = productSlugFromHref(link.href, window.location.origin)
    if (slug) prefetchProduct(qc, slug)
  }
  document.addEventListener('pointerover', warm, { passive: true })
  document.addEventListener('touchstart', warm, { passive: true })
  document.addEventListener('focusin', warm)
  return () => {
    document.removeEventListener('pointerover', warm)
    document.removeEventListener('touchstart', warm)
    document.removeEventListener('focusin', warm)
  }
}
