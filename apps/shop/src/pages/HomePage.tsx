import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { BannerCarousel } from '../components/BannerCarousel.tsx'
import { CategoryTiles, CategoryTilesSkeleton, HomeSections, TrustStrip } from '../components/HomeSections.tsx'
import { ProductCarousel } from '../components/ProductCarousel.tsx'
import { useCategories, useCollections } from '../lib/api.ts'
import { useStores } from '../lib/stores.ts'
import { useCmsHome, useHomeMeta } from '../lib/cms.ts'
import { useSwipe } from '../lib/swipe.ts'
import { SIZES } from '../lib/images.ts'
import { freeDeliveryCopy, usePublicSettings } from '../lib/settings.ts'
import { LaunchCountdown } from '../components/LaunchCountdown.tsx'

const slides = [
  {
    title: 'Soft starts for little ones',
    text: 'Organic cotton rompers, swaddles and sleepwear for the first year.',
    cta: 'Shop baby clothing',
    to: '/c/baby-clothing',
    image: 'baby',
    tint: 'bg-sky-50',
    alt: 'Smiling baby in a sky-blue cotton romper lying on a soft white blanket',
  },
  {
    title: 'Comfort for every trimester',
    text: 'Maternity and nursing wear made to move with you.',
    cta: 'Shop maternity',
    to: '/c/maternity-wear-and-accessories',
    image: 'maternity',
    tint: 'bg-berry-50',
    alt: 'Smiling pregnant woman in a dusty-rose kurta standing by a sunlit window',
  },
  {
    title: 'Sale on daily favourites',
    text: 'Save on rompers, sets, diapers and feeding essentials.',
    cta: 'Shop the sale',
    to: '/collections/sale',
    image: 'sale',
    tint: 'bg-tangerine-50',
    alt: 'Baby clothes, diapers, feeding bottles, socks and a teether laid out on a peach background',
  },
]

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Built-in hero shown when the CMS has no banners; swipes like BannerCarousel on touch screens. */
function Hero() {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [touching, setTouching] = useState(false)
  const [dragX, setDragX] = useState(0)
  const { freeDeliveryThresholdPaise } = usePublicSettings()
  const go = (i: number) => setIndex((i + slides.length) % slides.length)

  useEffect(() => {
    if (paused || touching || reducedMotion()) return
    const t = setInterval(() => setIndex((i) => (i + 1) % slides.length), 6000)
    return () => clearInterval(t)
  }, [paused, touching])

  // Same thresholds as BannerCarousel: a fifth of the width or a quick flick changes slide.
  const swipe = useSwipe({
    onStart: () => setTouching(true),
    onMove: (dx) => {
      if (!reducedMotion()) setDragX(dx)
    },
    onEnd: (dx, velocity) => {
      setTouching(false)
      setDragX(0)
      const width = window.innerWidth
      if (dx < -width / 5 || velocity < -0.5) go(index + 1)
      else if (dx > width / 5 || velocity > 0.5) go(index - 1)
    },
  })

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Highlights"
      className="relative overflow-hidden"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      {...swipe}
    >
      <div
        className={`flex touch-pan-y motion-reduce:transition-none ${dragX ? '' : 'transition-transform duration-500 ease-out'}`}
        style={{ transform: `translateX(calc(${-index * 100}% + ${dragX}px))` }}
      >
        {slides.map((s, i) => (
          <div
            key={s.title}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${slides.length}`}
            aria-hidden={i !== index}
            inert={i !== index}
            className={`relative w-full shrink-0 ${s.tint}`}
          >
            <picture>
              <source media="(max-width: 767px)" srcSet={`/banners/${s.image}-800.webp`} width={800} height={1000} />
              <img
                src={`/banners/${s.image}-1280.webp`}
                srcSet={`/banners/${s.image}-1280.webp 1280w, /banners/${s.image}-1920.webp 1920w`}
                sizes={SIZES.hero}
                width={1920}
                height={938}
                alt={s.alt}
                loading={i === 0 ? 'eager' : 'lazy'}
                fetchPriority={i === 0 ? 'high' : 'auto'}
                decoding={i === 0 ? 'sync' : 'async'}
                className="h-[26rem] w-full object-cover object-top sm:h-[32rem] md:object-right"
              />
            </picture>
            <div className="absolute inset-0 bg-gradient-to-t from-white from-25% via-white/85 via-45% to-transparent to-65% md:bg-gradient-to-r md:from-white/95 md:from-25% md:via-white/70 md:via-45% md:to-transparent md:to-65%" />
            <div className="container-page absolute inset-0 flex flex-col justify-end pb-12 md:justify-center md:pb-0">
              <div className="max-w-xl">
                {s.image === 'sale' && (
                  <p className="mb-3 inline-block rounded-full bg-white px-3 py-1 text-sm font-semibold text-tangerine-700 shadow-sm">{freeDeliveryCopy(freeDeliveryThresholdPaise)}</p>
                )}
                {i === 0 ? <h1 className="type-display">{s.title}</h1> : <h2 className="type-display">{s.title}</h2>}
                <p className="mt-2 max-w-md text-base text-ink/80 sm:mt-4 sm:text-lg">{s.text}</p>
                <Link to={s.to} className="btn-primary btn-lg mt-5 sm:mt-8">
                  {s.cta}
                </Link>
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="absolute inset-x-0 bottom-3 flex justify-center">
        {slides.map((s, i) => (
          <button
            key={s.title}
            type="button"
            aria-label={`Show slide ${i + 1}`}
            aria-current={i === index}
            onClick={() => setIndex(i)}
            className="grid size-8 place-items-center"
          >
            <span className={`size-2.5 rounded-full bg-ink transition-opacity ${i === index ? 'opacity-100' : 'opacity-25'}`} />
          </button>
        ))}
      </div>
    </section>
  )
}

function DefaultSections() {
  const collections = useCollections()
  const categories = useCategories()
  // A placeholder of the tiles' size until both lists arrive, so the sections below do not jump down when they render.
  if (collections.isPending || categories.isPending) return <CategoryTilesSkeleton />
  return (
    <>
      <CategoryTiles id="home-categories" title="Shop by Category" categories={categories.data ?? []} />
      {(collections.data ?? []).map((c) => (
        <ProductCarousel key={c.id} title={c.name} collection={c.slug} />
      ))}
    </>
  )
}

/** CMS banners and sections when the owner has set them up; otherwise (or if the CMS fails) the built-in layout. */
/** Links the real shops' /stores pages; hidden while loading, on error and when there are none. */
function StoresBand() {
  const { data } = useStores()
  const stores = data?.stores ?? []
  if (stores.length === 0) return null
  return (
    <section aria-labelledby="home-stores" className="container-page py-10">
      <h2 id="home-stores" className="type-h2">Visit our stores</h2>
      <ul className="mt-4 flex flex-wrap gap-3">
        {stores.map((s) => (
          <li key={s.slug}>
            <Link to={`/stores/${s.slug}`} className="btn-secondary">
              {s.name}
            </Link>
          </li>
        ))}
        <li>
          <Link to="/stores" className="btn-secondary">All stores</Link>
        </li>
      </ul>
    </section>
  )
}

export function HomePage() {
  const cms = useCmsHome()
  useHomeMeta()

  if (cms.isPending) {
    return (
      <div role="status" aria-label="Loading" className="h-[26rem] animate-pulse bg-mist sm:h-[32rem]" />
    )
  }
  const banners = cms.data?.banners ?? []
  const sections = cms.data?.sections ?? []
  return (
    <>
      {banners.length ? <BannerCarousel banners={banners} /> : <Hero />}
      <LaunchCountdown />
      {sections.length ? <HomeSections sections={sections} /> : <DefaultSections />}
      <TrustStrip />
      <StoresBand />
    </>
  )
}
