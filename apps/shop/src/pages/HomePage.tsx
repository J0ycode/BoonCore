import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { BannerCarousel } from '../components/BannerCarousel.tsx'
import { CategoryTiles, CategoryTilesSkeleton, HomeSections, TrustStrip } from '../components/HomeSections.tsx'
import { ProductCarousel } from '../components/ProductCarousel.tsx'
import { useCategories, useCollections } from '../lib/api.ts'
import { useStores } from '../lib/stores.ts'
import { useCmsHome, useHomeMeta } from '../lib/cms.ts'
import { useSwipe } from '../lib/swipe.ts'

const slides = [
  {
    title: 'Soft starts for little ones',
    text: 'Organic cotton rompers, swaddles and sleepwear for the first year.',
    cta: 'Shop baby clothing',
    to: '/c/baby-clothing',
    tint: 'bg-sky-50',
    accent: 'bg-sky',
  },
  {
    title: 'Comfort for every trimester',
    text: 'Maternity and nursing wear made to move with you.',
    cta: 'Shop maternity',
    to: '/c/maternity',
    tint: 'bg-berry-50',
    accent: 'bg-berry',
  },
  {
    title: 'Sale on daily favourites',
    text: 'Save on rompers, sets, diapers and feeding essentials.',
    cta: 'Shop the sale',
    to: '/collections/sale',
    tint: 'bg-tangerine-50',
    accent: 'bg-tangerine',
  },
]

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Built-in hero shown when the CMS has no banners; swipes like BannerCarousel on touch screens. */
function Hero() {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [touching, setTouching] = useState(false)
  const [dragX, setDragX] = useState(0)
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
            className={`w-full shrink-0 ${s.tint}`}
          >
            <div className="container-page grid items-center gap-8 pb-16 pt-12 sm:pb-24 sm:pt-20 md:grid-cols-[1.2fr_1fr]">
              <div>
                {i === 0 ? <h1 className="type-display max-w-xl">{s.title}</h1> : <h2 className="type-display max-w-xl">{s.title}</h2>}
                <p className="mt-4 max-w-md text-base text-muted sm:text-lg">{s.text}</p>
                <Link to={s.to} className="btn-primary btn-lg mt-8">
                  {s.cta}
                </Link>
              </div>
              <div aria-hidden className="relative mx-auto hidden aspect-square w-72 md:block">
                <div className={`absolute inset-6 rounded-full ${s.accent} opacity-15`} />
                <img src="/brand/icon.png" alt="Boon Baby baby shop logo" width={423} height={600} className="relative mx-auto h-full w-auto object-contain p-10" />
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
      {sections.length ? <HomeSections sections={sections} /> : <DefaultSections />}
      <TrustStrip />
      <StoresBand />
    </>
  )
}
