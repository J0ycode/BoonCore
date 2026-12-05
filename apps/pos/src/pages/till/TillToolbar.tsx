import { useEffect, useState, useSyncExternalStore } from 'react'
import { Icon, OverflowMenu, breakpoints, useIsBelow } from '@boon/ui'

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

const actionClass =
  'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-sm font-medium text-ink shadow-card hover:bg-mist aria-pressed:border-night aria-pressed:bg-night aria-pressed:text-on-night'

/**
 * The till's own toolbar inside the page (the app menu, bell, shift and account live in the shared shell):
 * counter name, connection, next bill number and the till actions that are not navigation.
 */
export function TillToolbar({
  counter,
  billNo,
  returnMode,
  onEditCounter,
  onToggleReturn,
  onReprint,
  onCash,
}: {
  counter: string
  billNo: string | null
  returnMode: boolean
  onEditCounter: () => void
  onToggleReturn: () => void
  onReprint: () => void
  onCash: () => void
}) {
  const online = useOnline()
  // Phones keep Returns in view and fold the rest into the "⋯" menu, so the bar stays one row at 360px.
  const phone = useIsBelow(breakpoints.cards)
  return (
    <section aria-label="Till status" className="flex items-center gap-x-4 gap-y-2 rounded-card border border-line bg-surface px-3 py-1.5 shadow-card sm:flex-wrap print:hidden">
      <dl className="flex min-w-0 flex-1 flex-wrap items-center max-sm:flex-nowrap max-sm:gap-x-3 gap-x-4 gap-y-1 text-sm">
        <div className="min-w-0">
          <dt className="sr-only">Counter</dt>
          <dd>
            <button type="button" onClick={onEditCounter} className="block min-h-11 max-w-full truncate font-semibold underline-offset-2 hover:underline sm:min-h-0">
              {counter || 'Name this counter'}
            </button>
          </dd>
        </div>
        <div className="hidden lg:block">
          <dt className="sr-only">Date and time</dt>
          <dd className="text-muted">
            <Clock />
          </dd>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <dt className="sr-only">Connection</dt>
          <dd className="flex items-center gap-1.5" role="status">
            <span aria-hidden="true" className={`size-2.5 rounded-full ${online ? 'bg-leaf' : 'bg-tangerine'}`} />
            {online ? 'Online' : 'Offline'}
          </dd>
        </div>
        {billNo && (
          <div>
            <dt className="sr-only">Next bill number</dt>
            <dd className="font-mono text-muted">{returnMode ? 'Return mode' : `Bill ${billNo}`}</dd>
          </div>
        )}
      </dl>
      <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">
        <button type="button" onClick={onToggleReturn} aria-pressed={returnMode} className={actionClass}>
          <Icon name="back" className="size-4" /> Returns
        </button>
        {phone ? (
          <OverflowMenu
            actions={[
              { label: 'Cash drawer', icon: 'till', onSelect: onCash },
              { label: 'Reprint last bill', icon: 'download', onSelect: onReprint },
            ]}
          />
        ) : (
          <>
            <button type="button" onClick={onCash} aria-keyshortcuts="Shift+F3" className={actionClass}>
              <Icon name="till" className="size-4" /> Cash
            </button>
            <button type="button" onClick={onReprint} className={actionClass}>
              <Icon name="download" className="size-4" /> Reprint last
            </button>
          </>
        )}
      </div>
    </section>
  )
}
