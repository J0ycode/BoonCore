import { useEffect, useId, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useLogout, useMe } from '../lib/shop.ts'
import { Avatar } from './Avatar.tsx'
import { BagIcon, ChevronIcon, HeartIcon, LogoutIcon, TruckIcon, UserIcon } from './Icons.tsx'

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

/** Links a signed-in customer gets in the header menu and the mobile drawer. */
export const accountLinks = [
  { to: '/account', label: 'My profile', Icon: UserIcon },
  { to: '/account#orders', label: 'My orders', Icon: BagIcon },
  { to: '/wishlist', label: 'Wishlist', Icon: HeartIcon },
  { to: '/track-order', label: 'Track order', Icon: TruckIcon },
] as const

const trigger =
  'group relative flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl px-1.5 text-white transition-colors hover:bg-white/10 focus-visible:outline-white sm:px-2'

/** Guest control content; also rendered invisibly while the session loads so nothing shifts. */
function GuestContent() {
  return (
    <>
      <span className="grid size-8 shrink-0 place-items-center rounded-full ring-1 ring-white/40 transition-colors group-hover:bg-white/10 group-hover:ring-white/70">
        <UserIcon width={18} height={18} aria-hidden />
      </span>
      <span className="hidden text-left leading-tight sm:block">
        <span className="block text-sm font-semibold">Log in</span>
        <span className="hidden text-[11px] font-medium text-white/70 lg:block">or sign up</span>
      </span>
    </>
  )
}

/**
 * Header account control: a "Log in" link for guests, and for signed-in customers a disclosure button
 * (avatar and first name) that opens profile, orders, wishlist, tracking and log out.
 */
export function AccountMenu() {
  const me = useMe()
  const logout = useLogout()
  const { pathname, hash } = useLocation()
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()

  // Close when the route changes (a link was followed).
  useEffect(() => setOpen(false), [pathname, hash])

  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      buttonRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (me.isPending) {
    return (
      <span aria-hidden className={`${trigger} invisible`}>
        <GuestContent />
      </span>
    )
  }

  if (!me.data) {
    return (
      <Link to="/account" aria-label="Log in" className={trigger}>
        <GuestContent />
      </Link>
    )
  }

  const c = me.data
  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Account menu for ${c.name}`}
        onClick={() => setOpen((v) => !v)}
        className={trigger}
      >
        <Avatar customer={c} ring />
        <span aria-hidden className="hidden max-w-28 truncate text-sm font-semibold lg:block">
          {firstName(c.name)}
        </span>
        <ChevronIcon
          aria-hidden
          width={16}
          height={16}
          className={`hidden text-white/70 transition-transform lg:block ${open ? '-rotate-90' : 'rotate-90'}`}
        />
      </button>
      {open && (
        <div
          id={menuId}
          className="absolute right-0 top-full z-40 mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-card border border-line bg-white p-2 text-ink shadow-lift"
        >
          <div className="flex items-center gap-3 px-3 pb-3 pt-2">
            <Avatar customer={c} size="md" />
            <div className="min-w-0">
              <p className="truncate font-semibold">{c.name}</p>
              <p className="truncate text-sm text-muted">{c.phone}</p>
            </div>
          </div>
          <ul className="border-t border-line py-1">
            {accountLinks.map(({ to, label, Icon }) => (
              <li key={to}>
                <Link to={to} className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors hover:bg-mist">
                  <Icon width={18} height={18} aria-hidden className="text-muted" />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="border-t border-line pt-1">
            <button
              type="button"
              onClick={() => logout.mutate(undefined, { onSuccess: () => setOpen(false) })}
              disabled={logout.isPending}
              className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-semibold text-berry-700 transition-colors hover:bg-berry-50 disabled:opacity-60"
            >
              <LogoutIcon width={18} height={18} aria-hidden />
              {logout.isPending ? 'Logging out…' : 'Log out'}
            </button>
            {logout.isError && (
              <p role="alert" className="px-3 pb-2 text-xs text-berry-700">
                Could not log out. Please try again.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/** The account block at the bottom of the mobile drawer. */
export function DrawerAccount({ rowClass }: { rowClass: string }) {
  const me = useMe()
  const logout = useLogout()

  if (!me.data) {
    return (
      <Link to="/account" className={`${rowClass} font-semibold`}>
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-night text-white">
          <UserIcon width={20} height={20} aria-hidden />
        </span>
        <span className="leading-tight">
          <span className="block text-sm">Log in or sign up</span>
          <span className="block text-xs font-normal text-muted">Track orders and save your wishlist</span>
        </span>
      </Link>
    )
  }
  const c = me.data
  return (
    <>
      <div className="flex items-center gap-3 px-5 pb-3 pt-3">
        <Avatar customer={c} size="md" />
        <div className="min-w-0">
          <p className="truncate font-semibold">Hi, {firstName(c.name)}</p>
          <p className="truncate text-sm text-muted">{c.phone}</p>
        </div>
      </div>
      <ul>
        {accountLinks.map(({ to, label, Icon }) => (
          <li key={to}>
            <Link to={to} className={`${rowClass} text-sm`}>
              <Icon width={20} height={20} aria-hidden className="text-muted" />
              {label}
            </Link>
          </li>
        ))}
        <li>
          <button
            type="button"
            onClick={() => logout.mutate()}
            disabled={logout.isPending}
            className={`${rowClass} w-full text-left text-sm font-semibold text-berry-700 disabled:opacity-60`}
          >
            <LogoutIcon width={20} height={20} aria-hidden />
            {logout.isPending ? 'Logging out…' : 'Log out'}
          </button>
        </li>
      </ul>
      {logout.isError && (
        <p role="alert" className="px-5 pb-2 text-xs text-berry-700">
          Could not log out. Please try again.
        </p>
      )}
    </>
  )
}
