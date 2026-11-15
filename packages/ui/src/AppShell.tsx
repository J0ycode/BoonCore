import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink } from 'react-router'
import { Spinner } from './Button.tsx'
import { Icon, type IconName } from './Icon.tsx'
import { NotificationSwitches, NotificationsBell, NotificationsPrompt } from './SecurityAlerts.tsx'
import type { NotificationAudience } from './securityAlerts.ts'

export type ShellNavItem = { to: string; label: string; icon: IconName; end?: boolean }
export type ShellNavSection = { id: string; label?: string; items: ShellNavItem[] }
export type ShellUser = { name: string; role: string }

type AppShellProps = {
  /** Shown under the logo, e.g. "Store system". */
  appName: string
  /** Accessible name of the main navigation landmark. */
  navLabel: string
  sections: ShellNavSection[]
  user: ShellUser
  onLogout: () => void
  loggingOut: boolean
  accountTo?: string
  /** "topbar" puts large touch-sized tabs in the header (POS); "sidebar" is the default admin layout. */
  layout?: 'sidebar' | 'topbar'
  /** Extra controls at the right of the top bar, e.g. the POS shop switcher. */
  topBarExtra?: ReactNode
  /** DEVELOPER or OWNER: the notifications bell, the one-time device prompt and the user-menu switches. */
  notifications?: NotificationAudience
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

function Brand({ appName, onNavigate }: { appName: string; onNavigate?: () => void }) {
  return (
    <Link to="/" onClick={onNavigate} className="flex min-w-0 items-center gap-2.5 rounded-lg">
      <img src="/brand/logo-dark.png" alt="Boon Baby" className="h-8 w-auto shrink-0" />
      {/* Wraps onto two short lines rather than truncating, so names like "Website admin" stay readable beside the logo. */}
      <span className="min-w-0 border-l border-line pl-2.5 text-[13px] leading-tight font-semibold text-balance text-ink/70">{appName}</span>
    </Link>
  )
}

function NavList({ sections, touch, onNavigate }: { sections: ShellNavSection[]; touch?: boolean; onNavigate?: () => void }) {
  const headingId = useId()
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    touch
      ? `flex min-h-12 items-center gap-3 rounded-lg px-4 text-base font-medium ${isActive ? 'bg-night text-white' : 'text-ink hover:bg-mist'}`
      : `flex min-h-9 items-center gap-3 rounded-lg px-3 py-1.5 text-sm ${isActive ? 'bg-mist font-semibold text-ink [&_svg]:text-night' : 'text-ink/75 hover:bg-mist/70 hover:text-ink [&_svg]:text-ink/55'}`
  return (
    <div className="space-y-5">
      {sections.map((section) => (
        <div key={section.id}>
          {section.label && (
            <h2 id={`${headingId}-${section.id}`} className="mb-1 px-3 font-sans text-xs font-semibold tracking-wide text-ink/60 uppercase">
              {section.label}
            </h2>
          )}
          <ul className="space-y-0.5" aria-labelledby={section.label ? `${headingId}-${section.id}` : undefined}>
            {section.items.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.end} className={linkClass} onClick={onNavigate}>
                  <Icon name={item.icon} className={touch ? 'size-6' : 'size-[18px]'} />
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

function UserMenu({ user, onLogout, loggingOut, accountTo, touch, notifications }: { user: ShellUser; onLogout: () => void; loggingOut: boolean; accountTo: string; touch?: boolean; notifications?: NotificationAudience }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()

  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const itemClass = `flex w-full items-center gap-2.5 rounded-md px-3 text-left text-sm hover:bg-mist disabled:opacity-50 ${touch ? 'min-h-12' : 'min-h-9'}`

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-2.5 rounded-lg px-1.5 text-left hover:bg-mist ${touch ? 'min-h-12' : 'min-h-10'}`}
      >
        <span aria-hidden="true" className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-night text-xs font-semibold text-white">
          {initials(user.name)}
        </span>
        <span className={`hidden min-w-0 ${touch ? 'xl:block' : 'sm:block'}`}>
          <span className="block max-w-40 truncate text-[13px] leading-tight font-semibold">{user.name}</span>
          <span className="block text-xs leading-tight text-ink/60">{user.role}</span>
        </span>
        <span className={`sr-only ${touch ? 'xl:hidden' : 'sm:hidden'}`}>Account: {user.name}</span>
        <Icon name="chevronDown" className="size-4 text-ink/60" />
      </button>
      <div
        id={menuId}
        hidden={!open}
        className="absolute right-0 z-40 mt-1.5 w-60 rounded-xl border border-line bg-white p-1.5 shadow-pop"
      >
        <div className="border-b border-line px-3 pt-1.5 pb-2.5">
          <p className="text-xs text-ink/60">Signed in as</p>
          <p className="truncate text-sm font-semibold">{user.name}</p>
          <p className="text-xs text-ink/60">{user.role}</p>
        </div>
        <ul className="pt-1.5">
          <li>
            <Link to={accountTo} className={itemClass} onClick={() => setOpen(false)}>
              <Icon name="key" className="size-4 text-ink/60" />
              Change password
            </Link>
          </li>
          {notifications && (
            <li>
              <NotificationSwitches audience={notifications} className={itemClass} />
            </li>
          )}
          <li>
            <button type="button" className={itemClass} onClick={onLogout} disabled={loggingOut}>
              {loggingOut ? <Spinner /> : <Icon name="logout" className="size-4 text-ink/60" />}
              {loggingOut ? 'Logging out…' : 'Log out'}
            </button>
          </li>
        </ul>
      </div>
    </div>
  )
}

export function AppShell({ appName, navLabel, sections, user, onLogout, loggingOut, accountTo = '/account/password', layout = 'sidebar', topBarExtra, notifications, children }: AppShellProps) {
  const drawerRef = useRef<HTMLDialogElement>(null)
  const touch = layout === 'topbar'
  /* The drawer and its button disappear once the permanent nav is shown. */
  const hideWide = 'lg:hidden'
  const closeDrawer = () => drawerRef.current?.close()

  const skipLink = (
    <a
      href="#main"
      className="sr-only rounded-lg bg-white px-3 py-2 font-medium shadow-pop focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
    >
      Skip to content
    </a>
  )

  const drawer = (
    <dialog
      ref={drawerRef}
      aria-label={navLabel}
      className={`m-0 h-dvh max-h-none w-72 max-w-[85vw] border-r border-line bg-white p-0 text-ink shadow-pop backdrop:bg-ink/45 open:animate-drawer-in print:hidden ${hideWide}`}
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <Brand appName={appName} onNavigate={closeDrawer} />
          <button
            type="button"
            onClick={closeDrawer}
            aria-label="Close menu"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-ink/70 hover:bg-mist"
          >
            <Icon name="close" />
          </button>
        </div>
        <nav aria-label={navLabel} className="flex-1 overflow-y-auto p-3">
          <NavList sections={sections} touch={touch} onNavigate={closeDrawer} />
        </nav>
      </div>
    </dialog>
  )

  const menuButton = (
    <button
      type="button"
      onClick={() => drawerRef.current?.showModal()}
      aria-label="Open menu"
      className={`inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-ink/80 hover:bg-mist ${hideWide}`}
    >
      <Icon name="menu" />
    </button>
  )

  const userMenu = <UserMenu user={user} onLogout={onLogout} loggingOut={loggingOut} accountTo={accountTo} touch={touch} notifications={notifications} />
  const bell = notifications && <NotificationsBell audience={notifications} touch={touch} />
  const pushPrompt = notifications && <NotificationsPrompt audience={notifications} />

  if (touch) {
    return (
      <div className="flex min-h-screen flex-col">
        {skipLink}
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-white px-3 py-2 print:hidden">
          {menuButton}
          <Brand appName={appName} />
          <nav aria-label={navLabel} className="ml-2 hidden lg:block">
            <ul className="flex gap-1.5">
              {sections.flatMap((s) => s.items).map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      `flex min-h-12 items-center gap-2 rounded-lg px-4 text-base font-medium ${isActive ? 'bg-night text-white' : 'text-ink hover:bg-mist'}`
                    }
                  >
                    <Icon name={item.icon} />
                    {item.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          <div className="ml-auto flex min-w-0 items-center gap-2">
            {topBarExtra}
            {bell}
            {userMenu}
          </div>
        </header>
        {drawer}
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 p-3 outline-none sm:p-4 print:p-0">
          {pushPrompt}
          {children}
        </main>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen">
      {skipLink}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-line bg-white lg:flex">
        <div className="flex h-14 items-center border-b border-line px-4">
          <Brand appName={appName} />
        </div>
        <nav aria-label={navLabel} className="flex-1 overflow-y-auto p-3">
          <NavList sections={sections} />
        </nav>
      </aside>
      {drawer}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-white/95 px-3 backdrop-blur sm:px-6">
          {menuButton}
          <div className="min-w-0 lg:hidden">
            <Brand appName={appName} />
          </div>
          <div className="ml-auto flex items-center gap-2">
            {topBarExtra}
            {bell}
            {userMenu}
          </div>
        </header>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 px-4 py-5 outline-none sm:px-6 sm:py-6">
          {pushPrompt}
          {children}
        </main>
      </div>
    </div>
  )
}

/** Centred card used by the sign-in and no-access screens. */
export function AuthLayout({ appName, title, children }: { appName: string; title: ReactNode; children: ReactNode }) {
  return (
    <main id="main" className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <img src="/brand/logo-dark.png" alt="Boon Baby" className="h-12 w-auto" />
          <p className="mt-3 text-xs font-semibold tracking-wide text-ink/60 uppercase">{appName}</p>
        </div>
        <div className="rounded-xl border border-line bg-white p-6 shadow-card sm:p-8">
          <h1 className="text-center text-xl font-semibold">{title}</h1>
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </main>
  )
}
