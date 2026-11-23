import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, ScrollRestoration, useLocation } from 'react-router'
import { useCategories, type CategoryNode } from '../lib/api.ts'
import { useCmsPages } from '../lib/cms.ts'
import { listenForProductPrefetch } from '../lib/prefetch.ts'
import { useCart, useWishlist } from '../lib/shop.ts'
import { freeDeliveryCopy, SOCIAL_LABELS, usePublicSettings, whatsappLink, type SocialProfiles } from '../lib/settings.ts'
import { cartCount } from '../lib/store.ts'
import {
  BagIcon,
  ChevronIcon,
  CloseIcon,
  HeartIcon,
  MenuIcon,
  TruckIcon,
  WhatsAppIcon,
} from './Icons.tsx'
import { AccountMenu, DrawerAccount } from './AccountMenu.tsx'
import { GoogleLoginReturn } from './GoogleLoginReturn.tsx'
import { SearchBox } from './SearchBox.tsx'

const year = new Date().getFullYear()
const MENU_ID = 'site-menu'

const onDark = 'transition-colors hover:bg-white/10 focus-visible:outline-white'
const iconLink = `relative grid size-11 place-items-center rounded-full text-white ${onDark}`
const actionLink = `relative flex min-h-11 min-w-11 flex-col items-center justify-center rounded-xl px-2 text-white ${onDark}`
const actionLabel = 'hidden text-[11px] font-medium leading-4 text-white/80 lg:block'

function Badge({ count }: { count: number }) {
  if (count === 0) return null
  return (
    <span
      aria-hidden
      className="absolute right-0.5 top-0.5 grid h-5 min-w-5 place-items-center rounded-pill bg-berry-700 px-1 text-[11px] font-semibold leading-none text-white ring-2 ring-night"
    >
      {count > 99 ? '99+' : count}
    </span>
  )
}

function MegaMenu({ categories }: { categories: CategoryNode[] }) {
  return (
    <nav aria-label="Categories" className="hidden border-t border-white/10 lg:block">
      <ul className="container-page flex items-center">
        {categories.map((c) => (
          <li key={c.id} className="group relative">
            <NavLink
              to={`/c/${c.slug}`}
              className={({ isActive }) =>
                `inline-flex min-h-11 items-center px-4 text-sm font-medium transition-colors hover:text-white focus-visible:outline-white ${isActive ? 'text-white underline decoration-berry decoration-2 underline-offset-[10px]' : 'text-white/80'}`
              }
            >
              {c.name}
            </NavLink>
            {c.children.length > 0 && (
              <div className="invisible absolute left-0 top-full z-30 w-max min-w-64 max-w-xl rounded-b-card border border-t-0 border-line bg-white p-3 opacity-0 shadow-lift transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100">
                <p className="eyebrow px-3 pb-2 pt-1">{c.name}</p>
                <ul className={`grid gap-x-2 ${c.children.length > 6 ? 'grid-cols-2' : ''}`}>
                  {c.children.map((s) => (
                    <li key={s.id}>
                      <Link to={`/c/${s.slug}`} className="flex min-h-10 items-center rounded-lg px-3 text-sm hover:bg-mist">
                        {s.name}
                      </Link>
                    </li>
                  ))}
                  <li className="col-span-full mt-2 border-t border-line pt-2">
                    <Link
                      to={`/c/${c.slug}`}
                      className="flex min-h-10 items-center rounded-lg px-3 text-sm font-semibold underline decoration-ink/30 underline-offset-4 hover:bg-mist"
                    >
                      Shop all {c.name}
                    </Link>
                  </li>
                </ul>
              </div>
            )}
          </li>
        ))}
        <li>
          <NavLink
            to="/collections/sale"
            className="inline-flex min-h-11 items-center px-4 text-sm font-semibold text-tangerine transition-colors hover:text-white focus-visible:outline-white"
          >
            Sale
          </NavLink>
        </li>
      </ul>
    </nav>
  )
}

const drawerRow = 'flex min-h-14 w-full items-center gap-3 px-5 text-left text-base'
const drawerSubRow = 'flex min-h-11 items-center px-8 text-sm'

/** Phones: the brand mark opens the menu, whose header shows the full logo with our name and a Home link. */
export function MenuLogoButton({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Open menu"
      aria-expanded={open}
      aria-controls={MENU_ID}
      className={`-ml-1 flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-xl px-1.5 text-white md:hidden ${onDark}`}
    >
      <img src="/brand/icon.png" alt="" width={423} height={600} className="h-9 w-auto" />
      <MenuIcon className="size-4" />
    </button>
  )
}

export function MobileDrawer({ categories, onClose }: { categories: CategoryNode[]; onClose: () => void }) {
  const [open, setOpen] = useState<number | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  // Focus moves into the drawer on open and back to the menu button on close.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    return () => opener?.focus()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [onClose])

  return (
    <div id={MENU_ID} className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
      <button type="button" aria-label="Close menu" className="absolute inset-0 bg-night/50" onClick={onClose} />
      <div className="absolute inset-y-0 left-0 flex w-[85%] max-w-sm flex-col overflow-y-auto bg-white shadow-lift">
        <div className="flex items-center justify-between gap-2 bg-night py-3 pl-4 pr-2">
          <img src="/brand/logo-full.png" alt="Boon Baby" width={600} height={180} className="h-14 w-auto min-w-0" />
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close menu" className={iconLink}>
            <CloseIcon />
          </button>
        </div>
        <Link to="/" onClick={onClose} className={`${drawerRow} border-b border-line font-semibold`}>
          Home
        </Link>
        <p className="eyebrow px-5 pb-2 pt-5">Shop by category</p>
        <ul className="divide-y divide-line border-y border-line">
          {categories.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                aria-expanded={open === c.id}
                onClick={() => setOpen(open === c.id ? null : c.id)}
                className={`${drawerRow} justify-between font-medium`}
              >
                {c.name}
                <ChevronIcon width={18} height={18} className={`transition-transform ${open === c.id ? 'rotate-90' : ''}`} />
              </button>
              {open === c.id && (
                <ul className="bg-mist py-1">
                  <li>
                    <Link to={`/c/${c.slug}`} className={`${drawerSubRow} font-semibold underline decoration-ink/30 underline-offset-4`}>
                      Shop all
                    </Link>
                  </li>
                  {c.children.map((s) => (
                    <li key={s.id}>
                      <Link to={`/c/${s.slug}`} className={drawerSubRow}>
                        {s.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
          <li>
            <Link to="/collections/sale" className={`${drawerRow} font-semibold text-tangerine-700`}>
              Sale
            </Link>
          </li>
        </ul>
        <div className="mt-4 border-t border-line pb-6 pt-2">
          <DrawerAccount rowClass={drawerRow} />
        </div>
      </div>
    </div>
  )
}

const footerLink = 'inline-flex min-h-8 items-center text-white/70 transition-colors hover:text-white focus-visible:outline-white'

function FooterColumn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-white">{title}</h2>
      <ul className="mt-4 grid gap-1">{children}</ul>
    </div>
  )
}

function Footer({ categories, chatUrl, social }: { categories: CategoryNode[]; chatUrl: string | null; social: SocialProfiles }) {
  const { data: pages = [] } = useCmsPages()
  const profiles = SOCIAL_LABELS.filter(([network]) => social[network])
  return (
    <footer className="mt-16 bg-night text-sm text-white/70">
      <div className="container-page grid gap-10 py-12 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div>
          <img src="/brand/wordmark.png" alt="Boon Baby" width={506} height={122} className="h-10 w-auto" />
          <p className="mt-4 max-w-xs leading-relaxed">Your one-stop essential for your baby.</p>
          {chatUrl && (
            <a
              href={chatUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-pill border border-white/20 px-5 font-medium text-white transition-colors hover:bg-white/10 focus-visible:outline-white"
            >
              <WhatsAppIcon width={18} height={18} /> Chat with us on WhatsApp
            </a>
          )}
          {profiles.length > 0 && (
            <ul className="mt-6 flex flex-wrap gap-x-4 gap-y-1" aria-label="Boon Baby on social media">
              {profiles.map(([network, label]) => (
                <li key={network}>
                  <a href={social[network]} target="_blank" rel="me noopener noreferrer" className={footerLink}>
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
        <FooterColumn title="Shop">
          {categories.map((c) => (
            <li key={c.id}>
              <Link to={`/c/${c.slug}`} className={footerLink}>
                {c.name}
              </Link>
            </li>
          ))}
        </FooterColumn>
        <FooterColumn title="Collections">
          <li><Link to="/collections/new-arrivals" className={footerLink}>New Arrivals</Link></li>
          <li><Link to="/collections/trending" className={footerLink}>Trending Now</Link></li>
          <li><Link to="/collections/sale" className={footerLink}>Sale</Link></li>
        </FooterColumn>
        <FooterColumn title="Help">
          <li><Link to="/track-order" className={footerLink}>Track order</Link></li>
          <li><Link to="/account" className={footerLink}>My account</Link></li>
          <li><Link to="/stores" className={footerLink}>Our stores</Link></li>
          <li><Link to="/blog" className={footerLink}>Blog</Link></li>
          {pages.map((p) => (
            <li key={p.slug}>
              <Link to={`/pages/${p.slug}`} className={footerLink}>
                {p.title}
              </Link>
            </li>
          ))}
        </FooterColumn>
      </div>
      <div className="border-t border-white/10">
        <p className="container-page py-5 text-xs text-white/60">© {year} Boon Baby. All prices in INR.</p>
      </div>
    </footer>
  )
}

/** True once the element has scrolled out of view; used to compact the sticky header. */
function useScrolledPast() {
  const ref = useRef<HTMLDivElement>(null)
  const [past, setPast] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([entry]) => setPast(!entry.isIntersecting))
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return [ref, past] as const
}

export function Layout() {
  const { data: categories = [] } = useCategories()
  const { pathname, search, key } = useLocation()
  // The drawer is open only for the location it was opened on, so navigating closes it.
  const [drawerFor, setDrawerFor] = useState<string | null>(null)
  const drawer = drawerFor === key
  const setDrawer = (open: boolean) => setDrawerFor(open ? key : null)
  const bagCount = cartCount(useCart().items)
  const wishCount = useWishlist().items.length
  const [announceRef, compact] = useScrolledPast()
  const queryClient = useQueryClient()
  useEffect(() => listenForProductPrefetch(queryClient), [queryClient])
  // Live from the API (ops settings); the chat opens prefilled with the page being viewed.
  const settings = usePublicSettings()
  const chatUrl = settings.whatsappNumber ? whatsappLink(settings.whatsappNumber, `${window.location.origin}${pathname}${search}`) : null

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-pill focus:bg-white focus:px-5 focus:py-3 focus:font-semibold focus:shadow-lift"
      >
        Skip to content
      </a>
      <div ref={announceRef} className="bg-berry-700 px-4 py-2 text-center text-xs font-medium tracking-wide text-white sm:text-sm">
        {freeDeliveryCopy(settings.freeDeliveryThresholdPaise)}
      </div>
      <header className={`sticky top-0 z-20 bg-night ${compact ? 'shadow-lift' : ''}`}>
        <div className={`container-page flex items-center gap-2 sm:gap-4 ${compact ? 'h-14' : 'h-16 lg:h-20'}`}>
          <button
            type="button"
            onClick={() => setDrawer(true)}
            aria-label="Open menu"
            aria-expanded={drawer}
            aria-controls={MENU_ID}
            className={`${iconLink} -ml-2 max-md:hidden lg:hidden`}
          >
            <MenuIcon />
          </button>
          <MenuLogoButton open={drawer} onOpen={() => setDrawer(true)} />
          <Link to="/" aria-label="Boon Baby home" className="shrink-0 rounded-lg focus-visible:outline-white max-md:hidden">
            <img
              src="/brand/logo-full.png"
              width={600}
              height={180}
              alt="Boon Baby"
              className={`w-auto ${compact ? 'h-9' : 'h-10 sm:h-12'}`}
            />
          </Link>
          <SearchBox id="search-desktop" key={pathname + search} className="mx-auto hidden w-full max-w-lg md:block" />
          <div className="-mr-2 ml-auto flex items-center gap-0.5 md:ml-0">
            {chatUrl && (
              <a
                href={chatUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Chat on WhatsApp"
                className={`${actionLink} hidden sm:flex`}
              >
                <WhatsAppIcon />
                <span aria-hidden className={actionLabel}>Chat</span>
              </a>
            )}
            <Link to="/track-order" aria-label="Track order" className={`${actionLink} hidden sm:flex`}>
              <TruckIcon />
              <span aria-hidden className={actionLabel}>Track</span>
            </Link>
            <AccountMenu />
            <Link to="/wishlist" aria-label={`Wishlist, ${wishCount} items`} className={actionLink}>
              <HeartIcon />
              <span aria-hidden className={actionLabel}>Wishlist</span>
              <Badge count={wishCount} />
            </Link>
            <Link to="/cart" aria-label={`Cart, ${bagCount} items`} className={actionLink}>
              <BagIcon />
              <span aria-hidden className={actionLabel}>Cart</span>
              <Badge count={bagCount} />
            </Link>
          </div>
        </div>
        <div className="container-page pb-3 md:hidden">
          <SearchBox id="search-mobile" key={pathname + search} />
        </div>
        <MegaMenu categories={categories} />
      </header>
      {drawer && <MobileDrawer categories={categories} onClose={() => setDrawer(false)} />}
      <main id="main" tabIndex={-1} className="min-h-svh flex-1 focus:outline-none">
        <GoogleLoginReturn />
        <Outlet />
      </main>
      <Footer categories={categories} chatUrl={chatUrl} social={settings.social} />
      {chatUrl && (
        <a
          href={chatUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Chat on WhatsApp"
          className="fixed bottom-4 right-4 z-30 grid size-14 place-items-center rounded-full bg-leaf-700 text-white shadow-lift transition-transform hover:scale-105 focus-visible:outline-offset-2 sm:hidden print:hidden"
        >
          <WhatsAppIcon width={26} height={26} />
        </a>
      )}
      <ScrollRestoration />
    </div>
  )
}
