/** WebP rendition of an uploaded image, as returned by the API: `/uploads/<uuid>-<w>.webp`. */
export type ImageVariant = { w: number; url: string }
/** Size and renditions the API sends alongside CMS image URLs; null for images that were never optimised. */
export type ImageInfo = { width: number; height: number; variants: ImageVariant[] } | null

/**
 * `sizes` per placement. Content is capped at max-w-7xl (1280px) with 16-32px side padding,
 * so the fixed px values are the widest each slot ever renders.
 */
export const SIZES = {
  /** Product grids: 2 columns on phones, 3 from sm, 4 from xl (also used by carousels at ~46% / 30% / 23%). */
  card: '(min-width: 1280px) 300px, (min-width: 640px) 31vw, 48vw',
  /** Product gallery main image: full width on phones, half the page from md. */
  gallery: '(min-width: 1280px) 560px, (min-width: 768px) 45vw, 100vw',
  /** Gallery thumbnails: 64px on phones, the 80px rail from md. */
  thumb: '80px',
  /** Homepage hero slides span the viewport. */
  hero: '100vw',
  /** Blog post cover inside the max-w-3xl article column. */
  blogCover: '(min-width: 800px) 768px, 100vw',
  /** Blog list cards: 1, 2 then 3 columns. */
  blogCard: '(min-width: 1280px) 400px, (min-width: 1024px) 31vw, (min-width: 640px) 48vw, 100vw',
  /** Wishlist grid: 2, 3 then 5 columns. */
  wishlist: '(min-width: 1280px) 240px, (min-width: 1024px) 19vw, (min-width: 640px) 31vw, 48vw',
  /** Cart, order and wishlist-row thumbnails (w-20 to w-28). */
  cartThumb: '112px',
  /** Banner strip image (h-20 w-32). */
  strip: '128px',
} as const

/** `srcset` value from renditions; undefined when there are none so the plain `src` is used. */
export function srcsetOf(variants: readonly ImageVariant[] | null | undefined): string | undefined {
  if (!variants || variants.length === 0) return undefined
  return [...variants]
    .sort((a, b) => a.w - b.w)
    .map((v) => `${v.url} ${v.w}w`)
    .join(', ')
}
