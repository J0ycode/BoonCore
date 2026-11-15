import type { ImgHTMLAttributes } from 'react'
import { thumbUrl, type ImageVariant } from '../lib/thumb.ts'

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & { url: string; variants?: readonly ImageVariant[] | null }

/** Thumbnail that loads the 320px rendition and falls back to the original upload when there is none. */
export function Thumb({ url, variants, alt, ...img }: Props) {
  return (
    <img
      {...img}
      alt={alt}
      src={thumbUrl(url, variants)}
      decoding="async"
      onError={(e) => {
        if (e.currentTarget.getAttribute('src') !== url) e.currentTarget.src = url
      }}
    />
  )
}
