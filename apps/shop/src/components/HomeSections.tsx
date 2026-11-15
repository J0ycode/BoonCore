import { Link } from 'react-router'
import { formatPrice } from '../lib/api.ts'
import type { CmsSection } from '../lib/cms.ts'
import { SIZES } from '../lib/images.ts'
import { Markdown } from '../lib/markdown.tsx'
import { usePublicSettings } from '../lib/settings.ts'
import { ChevronIcon, ShieldIcon, StoreIcon, TruckIcon } from './Icons.tsx'
import { NewsletterForm } from './NewsletterPopup.tsx'
import { ProductCarousel } from './ProductCarousel.tsx'
import { ResponsiveImage } from './ResponsiveImage.tsx'
import { SmartLink } from './SmartLink.tsx'

const tileTints = ['bg-sky-50', 'bg-leaf-50', 'bg-berry-50', 'bg-tangerine-50']
const dotTints = ['bg-sky', 'bg-leaf', 'bg-berry', 'bg-tangerine']

type Tile = { id: number; name: string; slug: string; children?: { name: string }[] }

/** Category tiles: tinted cards with the brand dot motif, used by the CMS block and the default home. */
export function CategoryTiles({ id, title, categories }: { id: string; title: string; categories: Tile[] }) {
  if (categories.length === 0) return null
  return (
    <section className="container-page py-10 sm:py-14" aria-labelledby={id}>
      <h2 id={id} className="type-h2">
        {title}
      </h2>
      <ul className="mt-6 grid grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-4">
        {categories.map((c, i) => (
          <li key={c.id}>
            <Link
              to={`/c/${c.slug}`}
              className={`group relative flex aspect-[4/5] flex-col justify-end overflow-hidden rounded-card p-4 transition-shadow hover:shadow-lift sm:aspect-square sm:p-6 ${tileTints[i % 4]}`}
            >
              <span aria-hidden className="absolute -right-6 -top-6 size-32 transition-transform duration-500 group-hover:scale-110 sm:size-40">
                <span className={`absolute inset-0 rounded-full opacity-25 ${dotTints[i % 4]}`} />
                <span className={`absolute left-6 top-14 size-8 rounded-full opacity-70 sm:size-10 ${dotTints[(i + 1) % 4]}`} />
              </span>
              <span className="relative block text-lg font-semibold leading-snug sm:text-xl">{c.name}</span>
              {c.children && c.children.length > 0 && (
                <span className="relative mt-1 line-clamp-2 block text-sm text-muted">
                  {c.children
                    .slice(0, 3)
                    .map((s) => s.name)
                    .join(' · ')}
                </span>
              )}
              <span className="relative mt-3 inline-flex items-center gap-1 text-sm font-semibold">
                Shop now
                <ChevronIcon width={16} height={16} className="transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

const trust = [
  // null: filled in with the live free-delivery threshold.
  { icon: TruckIcon, title: 'Free delivery', text: null },
  { icon: ShieldIcon, title: 'Secure payments', text: 'UPI, cards and netbanking via Cashfree' },
  { icon: StoreIcon, title: 'Shop in store', text: 'Shop here or visit a Boon Baby store' },
]

export function TrustStrip() {
  const { freeDeliveryThresholdPaise } = usePublicSettings()
  return (
    <section aria-label="Why shop with us" className="container-page py-10 sm:py-14">
      <ul className="grid gap-4 rounded-card bg-mist p-6 sm:grid-cols-3 sm:gap-6 sm:p-8">
        {trust.map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex items-center gap-4">
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-white text-indigo shadow-soft">
              <Icon />
            </span>
            <span>
              <span className="block font-semibold">{title}</span>
              <span className="block text-sm text-muted">{text ?? `On orders of ${formatPrice(freeDeliveryThresholdPaise)}+`}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function NewsletterBand() {
  return (
    <section aria-labelledby="newsletter-title" className="container-page pb-4">
      <div className="grid items-center gap-6 rounded-card bg-indigo-50 px-6 py-10 sm:px-10 lg:grid-cols-2 lg:gap-12">
        <div>
          <h2 id="newsletter-title" className="type-h2">
            Join the Boon Baby family
          </h2>
          <p className="mt-2 max-w-md text-muted">New arrivals, offers and baby-care tips, straight to your inbox.</p>
        </div>
        <NewsletterForm inline />
      </div>
    </section>
  )
}

function Section({ section }: { section: CmsSection }) {
  switch (section.type) {
    case 'COLLECTION_PRODUCTS':
      return (
        <ProductCarousel title={section.title || section.collection.name} collection={section.collection.slug} limit={section.limit} />
      )
    case 'CATEGORY_TILES':
      return <CategoryTiles id={`section-${section.id}`} title={section.title || 'Shop by Category'} categories={section.categories} />
    case 'BANNER_STRIP':
      return (
        <section className="container-page py-6" aria-label={section.title || 'Announcement'}>
          <div className="flex flex-col items-center gap-4 rounded-card bg-tangerine-50 p-6 text-center sm:flex-row sm:gap-6 sm:text-left">
            {section.imageUrl && (
              <ResponsiveImage
                src={section.imageUrl}
                alt=""
                variants={section.imageInfo?.variants}
                width={section.imageInfo?.width}
                height={section.imageInfo?.height}
                sizes={SIZES.strip}
                className="h-20 w-32 shrink-0 rounded-xl object-cover"
              />
            )}
            <p className="flex-1 text-lg font-semibold">{section.text}</p>
            {section.link && section.linkLabel && (
              <SmartLink to={section.link} className="btn-primary">
                {section.linkLabel}
              </SmartLink>
            )}
          </div>
        </section>
      )
    case 'RICH_TEXT':
      return (
        <section className="container-page py-10" aria-labelledby={section.title ? `section-${section.id}` : undefined}>
          <div className="mx-auto max-w-prose">
            {section.title && (
              <h2 id={`section-${section.id}`} className="type-h2">
                {section.title}
              </h2>
            )}
            <Markdown source={section.body} className="mt-4" />
          </div>
        </section>
      )
  }
}

/** CMS homepage blocks in the order the owner arranged them. */
export function HomeSections({ sections }: { sections: CmsSection[] }) {
  return (
    <>
      {sections.map((s) => (
        <Section key={s.id} section={s} />
      ))}
    </>
  )
}
