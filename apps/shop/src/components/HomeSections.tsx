import { Link } from 'react-router'
import { formatPrice } from '../lib/api.ts'
import type { CmsSection } from '../lib/cms.ts'
import { SIZES } from '../lib/images.ts'
import { Markdown } from '../lib/markdown.tsx'
import { usePublicSettings } from '../lib/settings.ts'
import { ChevronIcon, ShieldIcon, StoreIcon, TruckIcon } from './Icons.tsx'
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

/** Same box as CategoryTiles with four tiles, shown while categories load so the content below it does not jump. */
export function CategoryTilesSkeleton() {
  return (
    <div role="status" aria-label="Loading" className="container-page animate-pulse py-10 sm:py-14">
      <div className="h-9 w-1/2 rounded-lg bg-mist sm:h-10" />
      <div className="mt-6 grid grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="aspect-[4/5] rounded-card bg-mist sm:aspect-square" />
        ))}
      </div>
    </div>
  )
}

type TrustPoint ={ icon: typeof TruckIcon; title: string; text: string }

/** Why parents shop here: each point is a promise the shop keeps today. Keep them true; edit with the owner. */
function trustPoints(freeDelivery: string, hasWhatsApp: boolean): TrustPoint[] {
  return [
    {
      icon: StoreIcon,
      title: 'Real Boon Baby stores in Kerala',
      text: 'Feel the fabric and check the size in one of our shops before you buy, or order online and we deliver.',
    },
    {
      icon: ShieldIcon,
      title: '7-day returns on online orders',
      text: 'Changed your mind or got the wrong size? Return unused, undamaged items within 7 days of delivery.',
    },
    ...(hasWhatsApp
      ? [{ icon: ShieldIcon, title: 'Talk to a real person', text: 'Questions about size, fabric or an order? Chat with our team on WhatsApp and get a reply from someone in our store.' }]
      : []),
    { icon: TruckIcon, title: 'Packed by our own team', text: `Every online order is picked and packed at our Kerala store. ${freeDelivery}` },
    { icon: ShieldIcon, title: 'Secure payments', text: 'Pay by UPI, card or netbanking through Cashfree.' },
  ]
}

export function TrustStrip() {
  const { freeDeliveryThresholdPaise, whatsappNumber } = usePublicSettings()
  const freeDelivery = freeDeliveryThresholdPaise > 0 ? `Free delivery on orders of ${formatPrice(freeDeliveryThresholdPaise)} and above.` : ''
  return (
    <section aria-labelledby="home-why" className="container-page py-10 sm:py-14">
      <h2 id="home-why" className="type-h2">Why parents choose Boon Baby</h2>
      <p className="mt-3 max-w-3xl text-muted">
        Boon Baby is a baby shop in Kerala for newborn and baby clothing, baby care, toys and maternity wear. We stock soft, everyday
        essentials for babies and mums, from first outfits and swaddles to bath, feeding and nursery basics, and sell them in our own
        stores and online across India.
      </p>
      <ul className="mt-6 grid gap-4 rounded-card bg-mist p-6 sm:grid-cols-2 sm:gap-6 sm:p-8 lg:grid-cols-3">
        {trustPoints(freeDelivery, Boolean(whatsappNumber)).map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex items-start gap-4">
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-white text-indigo shadow-soft">
              <Icon />
            </span>
            <span>
              <h3 className="font-semibold">{title}</h3>
              <p className="text-sm text-muted">{text}</p>
            </span>
          </li>
        ))}
      </ul>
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
