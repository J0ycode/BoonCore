import { useEffect, useState, type KeyboardEvent } from 'react'
import type { CmsBanner } from '../lib/cms.ts'
import { SIZES, srcsetOf } from '../lib/images.ts'
import { useSwipe } from '../lib/swipe.ts'
import { ResponsiveImage } from './ResponsiveImage.tsx'
import { SmartLink } from './SmartLink.tsx'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Homepage hero from CMS banners. Autoplay stops on hover/focus/touch, with the pause button, and never runs under reduced motion.
 * On touch screens a horizontal swipe changes slide (the track follows the finger unless reduced motion is on).
 */
export function BannerCarousel({ banners }: { banners: CmsBanner[] }) {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(() => reducedMotion())
  const [hovered, setHovered] = useState(false)
  const [touching, setTouching] = useState(false)
  const [dragX, setDragX] = useState(0)
  const count = banners.length
  const current = Math.min(index, count - 1)
  const go = (i: number) => setIndex((i + count) % count)

  useEffect(() => {
    if (paused || hovered || touching || count < 2) return
    const t = setInterval(() => setIndex((i) => (i + 1) % count), 6000)
    return () => clearInterval(t)
  }, [paused, hovered, touching, count])

  // A swipe past a fifth of the width, or a quick flick, changes slide; anything less snaps back.
  const swipe = useSwipe({
    onStart: () => setTouching(true),
    onMove: (dx) => {
      if (count > 1 && !reducedMotion()) setDragX(dx)
    },
    onEnd: (dx, velocity) => {
      setTouching(false)
      setDragX(0)
      if (count < 2) return
      const width = window.innerWidth
      if (dx < -width / 5 || velocity < -0.5) go(current + 1)
      else if (dx > width / 5 || velocity > 0.5) go(current - 1)
    },
  })

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') go(current + 1)
    else if (e.key === 'ArrowLeft') go(current - 1)
    else return
    e.preventDefault()
  }

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Highlights"
      className="relative overflow-hidden bg-mist"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      onKeyDown={onKeyDown}
      {...swipe}
    >
      <div
        className={`flex touch-pan-y motion-reduce:transition-none ${dragX ? '' : 'transition-transform duration-500'}`}
        style={{ transform: `translateX(calc(${-current * 100}% + ${dragX}px))` }}
        aria-live={paused ? 'polite' : 'off'}
      >
        {banners.map((b, i) => (
          <div
            key={b.id}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${count}`}
            aria-hidden={i !== current}
            inert={i !== current}
            className="relative w-full shrink-0"
          >
            <picture>
              {b.mobileImageUrl && (
                <source
                  media="(max-width: 767px)"
                  srcSet={srcsetOf(b.mobileImageInfo?.variants) ?? b.mobileImageUrl}
                  sizes={SIZES.hero}
                  width={b.mobileImageInfo?.width}
                  height={b.mobileImageInfo?.height}
                />
              )}
              <ResponsiveImage
                src={b.imageUrl}
                alt=""
                variants={b.imageInfo?.variants}
                width={b.imageInfo?.width}
                height={b.imageInfo?.height}
                sizes={SIZES.hero}
                priority={i === 0}
                className="h-[26rem] w-full object-cover sm:h-[32rem]"
              />
            </picture>
            <div className="absolute inset-0 bg-gradient-to-t from-night/75 via-night/30 to-transparent sm:bg-gradient-to-r sm:from-night/70 sm:via-night/30" />
            <div className="container-page absolute inset-0 flex flex-col justify-end pb-24 text-white sm:justify-center sm:pb-0">
              {i === 0 ? (
                <h1 className="type-display max-w-xl text-white">{b.heading}</h1>
              ) : (
                <h2 className="type-display max-w-xl text-white">{b.heading}</h2>
              )}
              {b.subtext && <p className="mt-4 max-w-md text-base text-white/85 sm:text-lg">{b.subtext}</p>}
              {b.buttonLabel && b.buttonLink && (
                <SmartLink
                  to={b.buttonLink}
                  className="btn-light btn-lg mt-8 self-start"
                >
                  {b.buttonLabel}
                </SmartLink>
              )}
            </div>
          </div>
        ))}
      </div>
      {count > 1 && (
        <div className="absolute inset-x-0 bottom-4 flex items-center justify-center gap-1">
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}
            className="grid size-11 place-items-center rounded-full bg-white/90 text-ink shadow-soft hover:bg-white"
          >
            <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden="true">
              {paused ? <path d="M8 5v14l11-7z" /> : <path d="M7 5h4v14H7zm6 0h4v14h-4z" />}
            </svg>
          </button>
          <button
            type="button"
            onClick={() => go(current - 1)}
            aria-label="Previous slide"
            className="grid size-11 place-items-center rounded-full bg-white/90 text-ink shadow-soft hover:bg-white"
          >
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          {banners.map((b, i) => (
            <button
              key={b.id}
              type="button"
              aria-label={`Show slide ${i + 1}`}
              aria-current={i === current}
              onClick={() => setIndex(i)}
              className="grid size-8 place-items-center"
            >
              <span className={`size-2.5 rounded-full bg-white transition-opacity ${i === current ? 'opacity-100' : 'opacity-50'}`} />
            </button>
          ))}
          <button
            type="button"
            onClick={() => go(current + 1)}
            aria-label="Next slide"
            className="grid size-11 place-items-center rounded-full bg-white/90 text-ink shadow-soft hover:bg-white"
          >
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </button>
        </div>
      )}
    </section>
  )
}
