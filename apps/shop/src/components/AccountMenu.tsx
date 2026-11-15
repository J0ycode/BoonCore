import { useEffect, useId, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useLogout, useMe } from '../lib/shop.ts'
import { ChevronIcon, UserIcon } from './Icons.tsx'

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

/** Links a signed-in customer gets in the header menu and the mobile drawer. */
export const accountLinks = [
  { to: '/account', label: 'My profile' },
  { to: '/account#orders', label: 'My orders' },
  { to: '/wishlist', label: 'Wishlist' },
  { to: '/track-order', label: 'Track order' },
] as const

const trigger =
  'relative flex min-h-11 items-center gap-2 rounded-xl px-2 text-white transition-colors hover:bg-white/10 focus-visible:outline-white'

/**
 * Header account control: a "Log in" link for guests, and for signed-in customers a disclosure button
 * (their first name) that opens profile, orders, wishlist, tracking and log out.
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
    return <span aria-hidden className="block h-11 w-11 sm:w-20" />
  }

  if (!me.data) {
    return (
      <Link
        to="/account"
        className={`${trigger} rounded-pill border border-white/30 px-3 text-sm font-semibold sm:px-4`}
      >
        <UserIcon width={20} height={20} aria-hidden />
        <span>Log in</span>
      </Link>
    )
  }

  const name = firstName(me.data.name)
  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Account menu for ${me.data.name}`}
        onClick={() => setOpen((v) => !v)}
        className={trigger}
      >
        <span aria-hidden className="grid size-8 place-items-center rounded-full bg-white text-sm font-semibold text-night">
          {name.charAt(0).toUpperCase()}
        </span>
        <span aria-hidden className="hidden max-w-28 truncate text-sm font-semibold lg:block">
          {name}
        </span>
        <ChevronIcon aria-hidden width={16} height={16} className={`hidden rotate-90 transition-transform lg:block ${open ? '-rotate-90' : ''}`} />
      </button>
      {open && (
        <div
          id={menuId}
          className="absolute right-0 top-full z-40 mt-2 w-64 rounded-card border border-line bg-white p-2 text-ink shadow-lift"
        >
          <div className="border-b border-line px-3 pb-3 pt-2">
            <p className="truncate font-semibold">{me.data.name}</p>
            <p className="truncate text-sm text-muted">{me.data.phone}</p>
          </div>
          <ul className="py-1">
            {accountLinks.map((l) => (
              <li key={l.to}>
                <Link to={l.to} className="flex min-h-11 items-center rounded-lg px-3 text-sm hover:bg-mist">
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="border-t border-line pt-1">
            <button
              type="button"
              onClick={() => logout.mutate(undefined, { onSuccess: () => setOpen(false) })}
              disabled={logout.isPending}
              className="flex min-h-11 w-full items-center rounded-lg px-3 text-left text-sm font-semibold text-berry-700 hover:bg-mist disabled:opacity-60"
            >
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
      <Link to="/account" className={`${rowClass} text-sm font-semibold`}>
        <UserIcon width={20} height={20} /> Log in or sign up
      </Link>
    )
  }
  return (
    <>
      <p className="eyebrow px-5 pb-1 pt-2">Hi, {firstName(me.data.name)}</p>
      <ul>
        {accountLinks.map((l) => (
          <li key={l.to}>
            <Link to={l.to} className={`${rowClass} text-sm`}>
              {l.label}
            </Link>
          </li>
        ))}
        <li>
          <button
            type="button"
            onClick={() => logout.mutate()}
            disabled={logout.isPending}
            className={`${rowClass} w-full text-left text-sm font-semibold text-berry-700`}
          >
            {logout.isPending ? 'Logging out…' : 'Log out'}
          </button>
        </li>
      </ul>
    </>
  )
}
