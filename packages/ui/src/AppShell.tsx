import { Suspense, useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { AuthBackdrop, AuthIntro } from './Auth.tsx'
import { Spinner } from './Button.tsx'
import { Icon } from './Icon.tsx'
import { PageSkeleton } from './lazyPage.tsx'
import { PasskeyMenuItem } from './Passkey.tsx'
import { useDismiss } from './Menu.tsx'
import { APP_VERSION } from './pwa.ts'
import { activeNavItem, badgeLabel, formatBadge, itemCount, moreCount, shellTitle, type BadgeCounts, type ShellNavItem, type ShellNavSection } from './nav.ts'
import { NotificationSwitches, NotificationsBell, NotificationsPrompt } from './SecurityAlerts.tsx'
import { TesterSwitch, type TesterInfo } from './Staging.tsx'
import { ThemeSwitcher } from './ThemeSwitcher.tsx'
import type { NotificationAudience } from './securityAlerts.ts'

export type { ShellNavItem, ShellNavSection } from './nav.ts'
/** testMode: a TEST login working in the test copy; the shell shows a banner so it is never mistaken for live work. */
/** tester: staging only, shows the "Acting as" role switch. */
export type ShellUser = { name: string; role: string; testMode?: boolean; tester?: TesterInfo | null }

type AppShellProps = {
  /** Shown beside the logo, e.g. "Store system". */
  appName: string
  /** Accessible name of the main navigation landmark. */
  navLabel: string
  sections: ShellNavSection[]
  /** Phone bottom bar: the 4 most used destinations; a "More" tab that opens the full menu is added after them. */
  tabs?: ShellNavItem[]
  /** Waiting-work counts keyed by each item's badgeKey. */
  badges?: BadgeCounts
  user: ShellUser
  onLogout: () => void
  loggingOut: boolean
  accountTo?: string
  /** Header controls, e.g. the POS shop switcher or the shift check-out. Phones show them at the top of the menu drawer. */
  topBarExtra?: ReactNode
  /** Icon-sized controls that stay in the bar on every screen, e.g. a stock bell. */
  compactExtra?: ReactNode
  /** DEVELOPER or OWNER: the notifications bell, the one-time device prompt and the user-menu switches. */
  notifications?: NotificationAudience
  /** "compact" trims the page padding for full-screen workspaces like the till. */
  density?: 'comfortable' | 'compact'
  children: ReactNode
}

/** Turns "STORE_STAFF" into "Store staff". */
export const roleLabel = (role: string) => {
  const words = role.toLowerCase().split('_').join(' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('')

const RAIL_KEY = 'boon.shell.rail'

function Brand({ appName, onNavigate, iconOnly, large }: { appName: string; onNavigate?: () => void; iconOnly?: boolean; large?: boolean }) {
  const logo = `shrink-0 ${large ? 'h-12' : 'h-8'} ${iconOnly ? 'w-9 object-cover object-left' : 'w-auto'}`
  return (
    <Link
      to="/"
      onClick={onNavigate}
      aria-label={iconOnly ? `Boon Baby ${appName}, home` : undefined}
      className={`flex min-w-0 rounded-lg ${large ? 'flex-col items-start gap-1' : 'items-center gap-2.5'}`}
    >
      <img src="/brand/logo-dark.png" alt={iconOnly ? '' : 'Boon Baby'} width={600} height={180} className={`${logo} dark:hidden`} />
      <img src="/brand/logo-full.png" alt={iconOnly ? '' : 'Boon Baby'} width={600} height={180} className={`${logo} hidden dark:block`} />
      {!iconOnly && (
        <span className={`min-w-0 text-[13px] leading-tight font-semibold text-balance text-ink/70 ${large ? 'pl-1' : 'border-l border-line pl-2.5'}`}>{appName}</span>
      )}
    </Link>
  )
}

/** Number pill (or dot) for waiting work; hidden at 0. The count is in the link's accessible name, so the pill is aria-hidden. */
function CountPill({ count, dot, className = '' }: { count: number; dot?: boolean; className?: string }) {
  const text = formatBadge(count)
  if (!text) return null
  if (dot) return <span aria-hidden="true" className={`size-2.5 rounded-full bg-tangerine ring-2 ring-surface ${className}`} />
  return (
    <span aria-hidden="true" className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-critical-fill px-1.5 text-[11px] leading-none font-semibold text-white tabular-nums ${className}`}>
      {text}
    </span>
  )
}

const prefetchProps = (item: ShellNavItem) =>
  item.prefetch ? { onPointerEnter: item.prefetch, onFocus: item.prefetch, onTouchStart: item.prefetch } : {}

/** Grouped nav list. `mode` picks the drawer (touch sized), the collapsed tablet rail (icons) or the full sidebar. */
function NavList({ sections, activeTo, badges, mode, onNavigate }: { sections: ShellNavSection[]; activeTo?: string; badges?: BadgeCounts; mode: 'drawer' | 'rail' | 'sidebar'; onNavigate?: () => void }) {
  const headingId = useId()
  const rail = mode === 'rail'
  return (
    <div className={rail ? 'space-y-3' : 'space-y-5'}>
      {sections.map((section, index) => (
        <div key={section.id} className={rail && index > 0 ? 'border-t border-line pt-3' : undefined}>
          {section.label && (
            <h2 id={`${headingId}-${section.id}`} className={rail ? 'sr-only' : 'mb-1 px-3 font-sans text-xs font-semibold tracking-wide text-ink/60 uppercase'}>
              {section.label}
            </h2>
          )}
          <ul className="space-y-0.5" aria-labelledby={section.label ? `${headingId}-${section.id}` : undefined}>
            {section.items.map((item) => {
              const active = item.to === activeTo
              const count = itemCount(item, badges)
              const tone = active
                ? 'bg-night/[0.06] font-semibold text-ink [&_svg]:text-night before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-night'
                : 'text-ink/75 hover:bg-mist hover:text-ink [&_svg]:text-ink/55'
              const size = mode === 'drawer' ? 'min-h-12 px-3 text-[15px]' : rail ? 'size-11 justify-center' : 'min-h-9 px-3 text-sm pointer-coarse:min-h-11'
              return (
                <li key={item.to}>
                  <Link
                    to={item.to}
                    aria-current={active ? 'page' : undefined}
                    aria-label={rail || count ? badgeLabel(item, badges) : undefined}
                    title={rail ? item.label : undefined}
                    onClick={onNavigate}
                    {...prefetchProps(item)}
                    className={`relative flex items-center gap-3 rounded-lg ${size} ${tone}`}
                  >
                    <Icon name={item.icon} className={mode === 'drawer' ? 'size-[22px]' : 'size-[18px]'} />
                    {rail ? (
                      <CountPill count={count} dot={item.badgeDot} className="absolute -top-0.5 -right-0.5 h-4 min-w-4 px-1 text-[10px]" />
                    ) : (
                      <>
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        <CountPill count={count} dot={item.badgeDot} />
                      </>
                    )}
                  </Link>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </div>
  )
}

function UserMenu({ user, onLogout, loggingOut, accountTo, notifications }: { user: ShellUser; onLogout: () => void; loggingOut: boolean; accountTo: string; notifications?: NotificationAudience }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const close = useCallback(() => setOpen(false), [])
  useDismiss(open, close, rootRef, buttonRef)

  const itemClass = 'flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 text-left text-sm hover:bg-mist disabled:opacity-50 sm:min-h-9 pointer-coarse:min-h-11'

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 items-center gap-2 rounded-lg px-1 text-left hover:bg-mist"
      >
        <span aria-hidden="true" className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-night text-xs font-semibold text-on-night">
          {initials(user.name)}
        </span>
        <span className="hidden min-w-0 lg:block">
          <span className="block max-w-40 truncate text-[13px] leading-tight font-semibold">{user.name}</span>
          <span className="block text-xs leading-tight text-ink/60">{user.role}</span>
        </span>
        <span className="sr-only lg:hidden">Account: {user.name}</span>
        <Icon name="chevronDown" className="hidden size-4 text-ink/60 sm:block" />
      </button>
      <div id={menuId} hidden={!open} className="absolute right-0 z-40 mt-1.5 w-64 max-w-[calc(100vw-1.5rem)] rounded-xl border border-line bg-surface p-1.5 shadow-pop">
        <div className="border-b border-line px-3 pt-1.5 pb-2.5">
          <p className="text-xs text-ink/60">Signed in as</p>
          <p className="truncate text-sm font-semibold">{user.name}</p>
          <p className="text-xs text-ink/60">{user.role}</p>
        </div>
        <ul className="pt-1.5">
          <li>
            <Link to={accountTo} className={itemClass} onClick={close}>
              <Icon name="key" className="size-4 text-ink/60" />
              Change password
            </Link>
          </li>
          {!user.testMode && (
            <li>
              <PasskeyMenuItem role={user.tester?.realRole ?? user.role} className={itemClass} />
            </li>
          )}
          {notifications && (
            <li>
              <NotificationSwitches audience={notifications} className={itemClass} />
            </li>
          )}
          <li className="my-1 border-y border-line px-3 py-2.5">
            <ThemeSwitcher />
          </li>
          <li>
            <button type="button" className={itemClass} onClick={onLogout} disabled={loggingOut}>
              {loggingOut ? <Spinner /> : <Icon name="logout" className="size-4 text-ink/60" />}
              {loggingOut ? 'Logging out…' : 'Log out'}
            </button>
          </li>
        </ul>
        <p className="border-t border-line px-3 pt-2 pb-1 text-xs text-ink/60">Version {APP_VERSION}</p>
      </div>
    </div>
  )
}

/** Phone bottom bar: up to 4 tabs plus "More" (opens the drawer; its badge sums the badged items not shown as tabs). */
export function TabBar({ tabs, sections, activeTo, badges, onMore, navLabel }: { tabs: ShellNavItem[]; sections: ShellNavSection[]; activeTo?: string; badges?: BadgeCounts; onMore: () => void; navLabel: string }) {
  const more = moreCount(sections, tabs, badges)
  const inMore = activeTo !== undefined && !tabs.some((t) => t.to === activeTo)
  const cell = 'relative flex min-h-[var(--spacing-tabbar)] flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium'
  return (
    <nav aria-label={`${navLabel} shortcuts`} className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden print:hidden">
      <ul className="mx-auto flex max-w-lg">
        {tabs.map((item) => {
          const active = item.to === activeTo
          return (
            <li key={item.to} className="flex flex-1">
              <Link to={item.to} aria-current={active ? 'page' : undefined} aria-label={badgeLabel(item, badges)} {...prefetchProps(item)} className={`${cell} ${active ? 'text-night' : 'text-ink/60'}`}>
                <span className={`relative inline-flex h-7 w-12 items-center justify-center rounded-full ${active ? 'bg-night/[0.08]' : ''}`}>
                  <Icon name={item.icon} className="size-[22px]" />
                  <CountPill count={itemCount(item, badges)} dot={item.badgeDot} className="absolute -top-1 right-0 h-4 min-w-4 px-1 text-[10px]" />
                </span>
                <span className="max-w-full truncate">{item.label}</span>
              </Link>
            </li>
          )
        })}
        <li className="flex flex-1">
          <button type="button" onClick={onMore} aria-label={more ? `More, ${more} to check` : 'More'} className={`${cell} ${inMore ? 'text-night' : 'text-ink/60'}`}>
            <span className={`relative inline-flex h-7 w-12 items-center justify-center rounded-full ${inMore ? 'bg-night/[0.08]' : ''}`}>
              <Icon name="menu" className="size-[22px]" />
              <CountPill count={more} className="absolute -top-1 right-0 h-4 min-w-4 px-1 text-[10px]" />
            </span>
            More
          </button>
        </li>
      </ul>
    </nav>
  )
}

export function AppShell({ appName, navLabel, sections, tabs = [], badges, user, onLogout, loggingOut, accountTo = '/account/password', topBarExtra, compactExtra, notifications, density = 'comfortable', children }: AppShellProps) {
  const drawerRef = useRef<HTMLDialogElement>(null)
  const { pathname, search } = useLocation()
  const allItems = sections.flatMap((s) => s.items)
  const activeTo = activeNavItem(allItems, pathname, search)?.to
  const { title, backTo } = shellTitle(allItems, pathname, search)
  const [railOpen, setRailOpen] = useState(() => typeof localStorage !== 'undefined' && localStorage.getItem(RAIL_KEY) === 'open')
  const closeRef = useRef<HTMLButtonElement>(null)
  // Browsers without a working showModal (old iOS Safari, some in-app WebViews) get a plain open dialog with our own
  // overlay, Esc and scroll lock. It is tied to the path it was opened on, so navigating closes it.
  const [fallbackFor, setFallbackFor] = useState<string | null>(null)
  const fallbackOpen = fallbackFor === pathname
  const [modalOpen, setModalOpen] = useState(false)
  const drawerOpen = modalOpen || fallbackOpen
  const drawerId = useId()
  const closeDrawer = () => {
    setFallbackFor(null)
    const dialog = drawerRef.current
    if (dialog?.open && typeof dialog.close === 'function') dialog.close()
  }
  const openDrawer = () => {
    try {
      drawerRef.current?.showModal()
      setModalOpen(true)
    } catch {
      setFallbackFor(pathname)
    }
  }
  const toggleRail = () => {
    setRailOpen((v) => {
      try {
        localStorage.setItem(RAIL_KEY, v ? 'closed' : 'open')
      } catch {
        // Storage can be blocked (private mode); the rail still toggles for this visit.
      }
      return !v
    })
  }
  // A route change from outside the drawer (back button, a link in the page) must not leave it open.
  useEffect(() => {
    const dialog = drawerRef.current
    if (dialog?.open && typeof dialog.close === 'function') dialog.close()
  }, [pathname])
  useEffect(() => {
    if (!fallbackOpen) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const html = document.documentElement
    const overflow = html.style.overflow
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFallbackFor(null)
    }
    html.style.overflow = 'hidden'
    document.addEventListener('keydown', onKey)
    closeRef.current?.focus()
    return () => {
      html.style.overflow = overflow
      document.removeEventListener('keydown', onKey)
      opener?.focus()
    }
  }, [fallbackOpen])

  const compact = density === 'compact'
  const userMenu = <UserMenu user={user} onLogout={onLogout} loggingOut={loggingOut} accountTo={accountTo} notifications={notifications} />
  const bell = notifications && <NotificationsBell audience={notifications} />
  const hasTabs = tabs.length > 0

  return (
    // overflow-x-clip: one too-wide child (a long word, a table) must not widen a phone's layout viewport;
    // the fixed tab bar sits at that viewport's bottom, so it would ride up the screen while scrolling.
    // Clip, not hidden: no scroll container, so the sticky header and sidebar keep working.
    <div className="flex min-h-dvh overflow-x-clip" style={hasTabs ? ({ '--shell-tabbar': 'calc(var(--spacing-tabbar) + env(safe-area-inset-bottom))' } as CSSProperties) : undefined}>
      <a href="#main" className="sr-only rounded-lg bg-surface px-3 py-2 font-medium shadow-pop focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50">
        Skip to content
      </a>

      {/* Tablet: collapsible icon rail. Desktop: the full sidebar. Phones use the drawer instead. */}
      <aside className={`sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-line bg-surface md:flex print:hidden ${railOpen ? 'w-60' : 'w-[4.5rem] lg:w-60'}`}>
        <div className={`flex h-14 shrink-0 items-center border-b border-line ${railOpen ? 'px-4' : 'justify-center px-2 lg:justify-start lg:px-4'}`}>
          {!railOpen && (
            <div className="lg:hidden">
              <Brand appName={appName} iconOnly />
            </div>
          )}
          <div className={railOpen ? 'min-w-0' : 'hidden min-w-0 lg:block'}>
            <Brand appName={appName} />
          </div>
        </div>
        <nav aria-label={navLabel} className={`flex-1 overflow-y-auto ${railOpen ? 'p-3' : 'p-3 max-lg:px-3.5'}`}>
          {!railOpen && (
            <div className="lg:hidden">
              <NavList sections={sections} activeTo={activeTo} badges={badges} mode="rail" />
            </div>
          )}
          <div className={railOpen ? '' : 'hidden lg:block'}>
            <NavList sections={sections} activeTo={activeTo} badges={badges} mode="sidebar" />
          </div>
        </nav>
        <div className="shrink-0 border-t border-line p-2 lg:hidden">
          <button
            type="button"
            onClick={toggleRail}
            aria-expanded={railOpen}
            aria-label={railOpen ? 'Collapse menu' : 'Expand menu'}
            title={railOpen ? 'Collapse menu' : 'Expand menu'}
            className={`inline-flex size-11 items-center justify-center rounded-lg text-ink/70 hover:bg-mist ${railOpen ? '' : 'mx-auto flex'}`}
          >
            <Icon name="rail" className="size-5" />
          </button>
        </div>
      </aside>

      {/* Phone drawer: the full grouped menu, with the header extras that do not fit a 360px bar. */}
      {fallbackOpen && <div aria-hidden="true" onClick={closeDrawer} className="fixed inset-0 z-40 bg-black/50 md:hidden print:hidden" />}
      <dialog
        ref={drawerRef}
        id={drawerId}
        open={fallbackOpen || undefined}
        onClose={() => setModalOpen(false)}
        data-scroll-lock=""
        aria-label={navLabel}
        onClick={(e) => {
          if (e.target === e.currentTarget) closeDrawer()
        }}
        className={`m-0 h-dvh max-h-none w-80 max-w-[86vw] border-r border-line bg-surface p-0 text-ink shadow-pop backdrop:bg-black/50 open:animate-drawer-in [&:not([open])]:hidden md:hidden print:hidden ${fallbackOpen ? 'fixed inset-y-0 left-0 z-50' : ''}`}
      >
        <div className="flex h-full flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]">
          <div className="flex items-center justify-between gap-2 border-b border-line py-2 pr-2 pl-4">
            <Brand appName={appName} onNavigate={closeDrawer} large />
            <button ref={closeRef} type="button" onClick={closeDrawer} aria-label="Close menu" className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-ink/70 hover:bg-mist">
              <Icon name="close" />
            </button>
          </div>
          {topBarExtra && <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">{topBarExtra}</div>}
          <nav aria-label={navLabel} className="flex-1 overflow-y-auto overscroll-contain p-3">
            <NavList sections={sections} activeTo={activeTo} badges={badges} mode="drawer" onNavigate={closeDrawer} />
          </nav>
          <ThemeSwitcher className="shrink-0 border-t border-line px-4 py-3" />
        </div>
      </dialog>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className={`sticky top-0 z-30 flex items-center gap-1.5 border-b border-line bg-surface/95 pt-[env(safe-area-inset-top)] backdrop-blur print:hidden ${compact ? 'min-h-12 px-2 sm:px-3' : 'min-h-14 px-2 sm:px-4 lg:px-6'}`}>
          {backTo && (
            <Link to={backTo} aria-label={`Back to ${title}`} className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-ink/80 hover:bg-mist md:hidden">
              <Icon name="back" />
            </Link>
          )}
          {/* Phones: the brand mark is the menu button; the drawer it opens shows the full lockup with our name. */}
          <button
            type="button"
            onClick={openDrawer}
            aria-label="Open menu"
            aria-expanded={drawerOpen}
            aria-controls={drawerId}
            className="inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-lg px-1.5 text-ink/70 hover:bg-mist md:hidden"
          >
            <img src="/brand/icon.png" alt="" width={423} height={600} className="h-8 w-auto" />
            <Icon name="menu" className="size-4" />
          </button>
          <p className="min-w-0 flex-1 truncate text-base font-semibold text-ink md:hidden">{title ?? appName}</p>
          <div className="hidden min-w-0 flex-1 md:block" />
          <div className="flex shrink-0 items-center gap-1.5">
            {topBarExtra && <div className="hidden items-center gap-2 md:flex">{topBarExtra}</div>}
            {compactExtra}
            <TesterSwitch tester={user.tester} />
            {bell}
            {userMenu}
          </div>
        </header>
        <main
          id="main"
          tabIndex={-1}
          className={`min-w-0 flex-1 outline-none print:p-0 ${compact ? 'p-2 sm:p-3' : 'px-gutter py-4 sm:py-5 lg:px-gutter-wide lg:py-6'} ${hasTabs ? 'max-md:pb-[calc(var(--shell-tabbar)+1rem)] max-md:[--shell-bottom:var(--shell-tabbar)]' : ''}`}
        >
          {user.testMode && <TestModeBanner />}
          {notifications && <NotificationsPrompt audience={notifications} />}
          {/* Route pages load as separate chunks; the shell stays put while one downloads. */}
          <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
        </main>
      </div>

      {hasTabs && <TabBar tabs={tabs} sections={sections} activeTo={activeTo} badges={badges} onMore={openDrawer} navLabel={navLabel} />}
    </div>
  )
}

/** Shown on every page of a TEST login. */
export function TestModeBanner() {
  return (
    <div role="status" className="mb-4 rounded-lg border-2 border-dashed border-warning bg-warning-bg px-4 py-2.5 text-sm text-ink print:hidden">
      <strong>Test mode.</strong> You are working in a test copy of the shop data. Nothing you do here is saved to the real shop, and no
      emails, messages or payments go out.
    </div>
  )
}

export const TEST_ROLE_LABELS: Record<string, { label: string; hint: string }> = {
  OWNER: { label: 'Owner', hint: 'Everything, including purchase prices and reports' },
  DEVELOPER: { label: 'Developer', hint: 'Everything, plus staff logins and settings' },
  STORE_STAFF: { label: 'Store staff', hint: 'Products, stock, imports and transfers' },
  STAFF: { label: 'Shop staff', hint: 'The till (POS) and shop stock' },
}

/** Second login step for a TEST login: which role to test as. */
export function TestRolePicker({ roles, onPick, onBack, pending }: { roles: string[]; onPick: (role: string) => void; onBack: () => void; pending?: string | null }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink/70">This is a test login. Choose the role to test as. Nothing you do will be saved to the real shop data.</p>
      <ul className="space-y-2">
        {roles.map((role) => (
          <li key={role}>
            <button
              type="button"
              disabled={pending != null}
              onClick={() => onPick(role)}
              className="flex min-h-11 w-full flex-col items-start rounded-lg border border-line px-4 py-2.5 text-left hover:border-ink/40 hover:bg-ink/5 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60"
            >
              <span className="font-semibold">{pending === role ? 'Signing in…' : (TEST_ROLE_LABELS[role]?.label ?? roleLabel(role))}</span>
              {TEST_ROLE_LABELS[role] && <span className="text-xs text-ink/60">{TEST_ROLE_LABELS[role].hint}</span>}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={onBack} className="min-h-11 text-sm font-medium text-ink/70 underline">
        Back
      </button>
    </div>
  )
}

/**
 * Sign-in and no-access screen: brand intro beside a dashboard card. Follows the app theme set on <html>
 * (Light, Dark or System, same key and inline script as the dashboards); `staff-auth` adds the soft backdrop.
 */
export function AuthLayout({ appName, title, subtitle, children }: { appName: string; title: ReactNode; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="staff-auth relative isolate min-h-dvh overflow-x-clip text-ink">
      <AuthBackdrop />
      <main
        id="main"
        className="relative mx-auto grid min-h-dvh w-full max-w-6xl content-center items-center gap-8 pt-[max(2rem,env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] pb-[max(2rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] sm:gap-10 sm:px-8 lg:grid-cols-2 lg:gap-16 lg:px-12"
      >
        <AuthIntro />
        <div className="mx-auto w-full max-w-md rounded-xl border border-line bg-surface p-6 shadow-card sm:p-10 lg:mr-0">
          <p className="text-xs font-semibold tracking-wide text-muted uppercase">{appName}</p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-ink sm:text-3xl">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted sm:text-base">{subtitle}</p>}
          <div className="mt-6 sm:mt-8">{children}</div>
        </div>
      </main>
    </div>
  )
}
