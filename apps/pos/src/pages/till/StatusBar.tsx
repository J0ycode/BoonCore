import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router'
import { Icon, roleLabel } from '@boon/ui'
import { ShiftCheckOut } from '../../components/ShiftCheckOut.tsx'
import { StockBell } from '../../components/StockBell.tsx'
import type { StaffUser } from '../../lib/api.ts'
import { setShopId } from '../../lib/shop.ts'
import type { Shop } from '../../lib/pos.ts'

const subscribeOnline = (cb: () => void) => {
  window.addEventListener('online', cb)
  window.addEventListener('offline', cb)
  return () => {
    window.removeEventListener('online', cb)
    window.removeEventListener('offline', cb)
  }
}
export const useOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine)

const istClock = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

function Clock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000)
    return () => clearInterval(timer)
  }, [])
  return (
    <time dateTime={now.toISOString()} className="tabular-nums">
      {istClock.format(now)}
    </time>
  )
}

const linkClass =
  'inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-white/90 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white'

export function StatusBar({
  shop,
  user,
  counter,
  billNo,
  returnMode,
  onEditCounter,
  onToggleReturn,
  onReprint,
  onCash,
  onSignOut,
}: {
  shop: Shop
  user: StaffUser
  counter: string
  billNo: string | null
  returnMode: boolean
  onEditCounter: () => void
  onToggleReturn: () => void
  onReprint: () => void
  onCash: () => void
  onSignOut: () => void
}) {
  const online = useOnline()
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-night px-3 py-1.5 text-white print:hidden">
      <a
        href="#scan"
        className="sr-only rounded-lg bg-white px-3 py-2 font-medium text-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
      >
        Skip to scan box
      </a>
      <div className="flex min-w-0 items-center gap-3">
        <img src="/brand/icon.png" alt="" className="size-8 rounded-md" />
        <div className="min-w-0 leading-tight">
          <p className="truncate text-sm font-semibold">{shop.name}</p>
          <button type="button" onClick={onEditCounter} className="text-xs text-white/70 underline-offset-2 hover:underline">
            {counter || 'Name this counter'}
          </button>
        </div>
      </div>
      <dl className="flex items-center gap-4 text-sm">
        <div>
          <dt className="sr-only">Cashier</dt>
          <dd>
            {user.name} <span className="text-white/60">· {roleLabel(user.role)}</span>
          </dd>
        </div>
        <div className="hidden lg:block">
          <dt className="sr-only">Date and time</dt>
          <dd>
            <Clock />
          </dd>
        </div>
        <div className="flex items-center gap-1.5">
          <dt className="sr-only">Connection</dt>
          <dd className="flex items-center gap-1.5" role="status">
            <span aria-hidden="true" className={`size-2.5 rounded-full ${online ? 'bg-leaf' : 'bg-tangerine'}`} />
            {online ? 'Online' : 'Offline'}
          </dd>
        </div>
        {billNo && (
          <div>
            <dt className="sr-only">Next bill number</dt>
            <dd className="font-mono text-white/80">{returnMode ? 'Return mode' : `Bill ${billNo}`}</dd>
          </div>
        )}
      </dl>
      <div className="ml-auto flex items-center gap-1">
        <ShiftCheckOut user={user} tone="dark" />
        <StockBell shopId={shop.id} tone="dark" />
      </div>
      <nav aria-label="Till" className="flex flex-wrap items-center gap-1">
        <Link to="/sales" className={linkClass}>
          <Icon name="receipt" className="size-4" /> Sales
        </Link>
        <button type="button" onClick={onToggleReturn} aria-pressed={returnMode} className={`${linkClass} ${returnMode ? 'bg-white/15' : ''}`}>
          <Icon name="back" className="size-4" /> Returns
        </button>
        <Link to="/day" className={linkClass}>
          <Icon name="dayClose" className="size-4" /> Day close
        </Link>
        <Link to="/stock" className={linkClass}>
          <Icon name="stock" className="size-4" /> Stock
        </Link>
        <Link to="/attendance" className={linkClass}>
          <Icon name="check" className="size-4" /> Attendance
        </Link>
        <button type="button" onClick={onCash} aria-keyshortcuts="Shift+F3" className={linkClass}>
          <Icon name="till" className="size-4" /> Cash
        </button>
        <button type="button" onClick={onReprint} className={linkClass}>
          <Icon name="download" className="size-4" /> Reprint last
        </button>
        <details className="relative">
          <summary className={`${linkClass} cursor-pointer list-none`}>
            <Icon name="user" className="size-4" /> Account <Icon name="chevronDown" className="size-4" />
          </summary>
          <div className="absolute right-0 z-30 mt-1 w-52 rounded-xl border border-line bg-white p-1 text-ink shadow-pop">
            <Link to="/account/password" className="flex min-h-11 items-center rounded-lg px-3 text-sm hover:bg-mist">
              Change password
            </Link>
            <button type="button" onClick={() => setShopId(null)} className="flex min-h-11 w-full items-center rounded-lg px-3 text-sm hover:bg-mist">
              Change shop
            </button>
            <button type="button" onClick={onSignOut} className="flex min-h-11 w-full items-center rounded-lg px-3 text-sm text-critical hover:bg-mist">
              Sign out
            </button>
          </div>
        </details>
      </nav>
    </header>
  )
}
