export type ImageVariant = { w: number; url: string }

const UPLOAD = /^\/uploads\/([a-f0-9-]{36})\.(jpg|png|webp)$/

/**
 * URL of the 320px WebP rendition used for admin thumbnails. Known renditions win; an image with an empty list is
 * smaller than 320px, so its original is used. Without a list (CMS uploads, images not backfilled yet) the
 * `/uploads/<uuid>-320.webp` name is derived; <Thumb> falls back to the original if that file does not exist.
 */
export function thumbUrl(url: string, variants?: readonly ImageVariant[] | null): string {
  if (variants) return variants.find((v) => v.w === 320)?.url ?? url
  const m = UPLOAD.exec(url)
  return m ? `/uploads/${m[1]}-320.webp` : url
}
