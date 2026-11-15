import { srcsetOf, type ImageVariant } from '../lib/images.ts'

type Props = {
  src: string
  alt: string
  /** A value from SIZES describing how wide this slot renders. */
  sizes: string
  variants?: readonly ImageVariant[] | null
  width?: number | null
  height?: number | null
  /** The LCP image: loads eagerly with high fetch priority. Everything else is lazy. */
  priority?: boolean
  className?: string
}

/** Image with srcset/sizes from API renditions, intrinsic size to avoid layout shift and a neutral placeholder. */
export function ResponsiveImage({ src, alt, sizes, variants, width, height, priority = false, className = '' }: Props) {
  const srcSet = srcsetOf(variants)
  return (
    <img
      src={src}
      srcSet={srcSet}
      sizes={srcSet ? sizes : undefined}
      alt={alt}
      width={width ?? undefined}
      height={height ?? undefined}
      loading={priority ? 'eager' : 'lazy'}
      decoding={priority ? undefined : 'async'}
      fetchPriority={priority ? 'high' : 'auto'}
      className={`bg-mist ${className}`}
    />
  )
}
