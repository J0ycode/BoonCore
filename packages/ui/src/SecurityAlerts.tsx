import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { Button, Spinner } from './Button.tsx'
import { Icon } from './Icon.tsx'
import {
  CATEGORY_LABELS,
  audienceCategories,
  bellLabel,
  dismissPushPrompt,
  enablePush,
  fetchNotifications,
  getPushState,
  isPushPromptDismissed,
  markAllNotificationsRead,
  markNotificationRead,
  notificationChips,
  notificationHref,
  pushPromptText,
  refreshPushState,
  setPushCategory,
  subscribePushState,
  unreadBadge,
  type NotificationAudience,
  type NotificationCategory,
  type PushState,
  type StaffNotifications,
} from './securityAlerts.ts'

export const NOTIFICATIONS_POLL_MS = 30_000

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })

function usePushState(): PushState {
  const value = useSyncExternalStore(subscribePushState, getPushState, getPushState)
  useEffect(() => {
    if (getPushState().status === 'unknown') void refreshPushState().catch(() => undefined)
  }, [])
  return value
}

type Filter = NotificationCategory | 'ALL'

/** Category filter chips; a pressed-state button group. */
export function NotificationChips({
  audience,
  unreadByCategory,
  value,
  onChange,
}: {
  audience: NotificationAudience
  unreadByCategory: StaffNotifications['unreadByCategory']
  value: Filter
  onChange: (next: Filter) => void
}) {
  return (
    <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5 px-3 py-2">
      {notificationChips(audience, unreadByCategory).map((chip) => (
        <button
          key={chip.id}
          type="button"
          aria-pressed={value === chip.id}
          onClick={() => onChange(chip.id)}
          className={`min-h-8 rounded-full border px-3 text-[13px] ${value === chip.id ? 'border-night bg-night text-white' : 'border-line-strong bg-white text-ink hover:bg-mist'}`}
        >
          {chip.label}
          {chip.unread > 0 && <span className="ml-1 font-semibold">{chip.unread}</span>}
        </button>
      ))}
    </div>
  )
}

/** Top-bar bell for DEVELOPER and OWNER: unread sales, sign-ins (and security for developers), refreshed every 30 s. */
export function NotificationsBell({ audience, touch }: { audience: NotificationAudience; touch?: boolean }) {
  const [data, setData] = useState<StaffNotifications | null>(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState<Filter>('ALL')
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const category = filter === 'ALL' ? undefined : filter

  useEffect(() => {
    let live = true
    const load = () =>
      fetchNotifications(category).then(
        (next) => {
          if (!live) return
          setData(next)
          setFailed(false)
        },
        () => live && setFailed(true),
      )
    void load()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, NOTIFICATIONS_POLL_MS)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [category])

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

  const reload = () => fetchNotifications(category).then(setData, () => setFailed(true))
  const unread = data?.unread ?? 0
  const badge = unreadBadge(unread)
  const shownUnread = category ? (data?.unreadByCategory[category] ?? 0) : unread

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={bellLabel(unread)}
        onClick={() => setOpen((v) => !v)}
        className={`relative inline-flex shrink-0 items-center justify-center rounded-lg text-ink/80 hover:bg-mist ${touch ? 'size-12' : 'size-10'}`}
      >
        <Icon name="bell" />
        {badge && (
          <span aria-hidden="true" className="absolute top-1 right-1 min-w-4.5 rounded-full bg-critical-fill px-1 text-center text-[11px] leading-4.5 font-semibold text-white">
            {badge}
          </span>
        )}
      </button>
      <div id={panelId} hidden={!open} className="absolute right-0 z-40 mt-1.5 w-80 max-w-[90vw] rounded-xl border border-line bg-white p-1.5 shadow-pop">
        <div className="flex items-center justify-between gap-2 border-b border-line px-3 pt-1.5 pb-2">
          <p className="text-sm font-semibold">Notifications</p>
          {shownUnread > 0 && (
            <Button variant="plain" size="sm" onClick={() => void markAllNotificationsRead(category).then(reload, () => setFailed(true))}>
              Mark all read
            </Button>
          )}
        </div>
        <NotificationChips audience={audience} unreadByCategory={data?.unreadByCategory ?? {}} value={filter} onChange={setFilter} />
        {!data && !failed && (
          <p className="flex items-center gap-2 px-3 py-3 text-sm text-ink/70">
            <Spinner /> Loading…
          </p>
        )}
        {failed && <p className="px-3 py-3 text-sm text-critical">Could not load notifications. Retrying shortly.</p>}
        {data && data.items.length === 0 && <p className="px-3 py-3 text-sm text-ink/70">Nothing here yet.</p>}
        {data && data.items.length > 0 && (
          <ul className="max-h-96 overflow-y-auto border-t border-line pt-1">
            {data.items.map((n) => (
              <li key={n.id}>
                <a
                  href={notificationHref(n, data.opsOrigin)}
                  onClick={() => {
                    if (!n.readAt) void markNotificationRead(n.id).catch(() => undefined)
                  }}
                  className={`block rounded-md px-3 py-2 text-sm hover:bg-mist ${n.readAt ? 'text-ink/70' : 'font-medium text-ink'}`}
                >
                  {!n.readAt && <span className="sr-only">Unread: </span>}
                  <span className="mb-0.5 block text-xs font-semibold text-ink/60">{CATEGORY_LABELS[n.category]}</span>
                  {n.summary}
                  <span className="mt-0.5 block text-xs font-normal text-ink/60">{when(n.createdAt)} IST</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** One-time offer to get notifications on this device. The browser prompt only appears after "Turn on". */
export function NotificationsPrompt({ audience }: { audience: NotificationAudience }) {
  const { status } = usePushState()
  const [dismissed, setDismissed] = useState(() => isPushPromptDismissed())
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  if (dismissed || status !== 'off' || Notification.permission !== 'default') return null

  const close = () => {
    dismissPushPrompt()
    setDismissed(true)
  }
  const turnOn = async () => {
    setBusy(true)
    setProblem(null)
    try {
      const next = await enablePush()
      if (next.status === 'on' || next.status === 'blocked') close()
      else setProblem('Notifications are not available on this device right now.')
    } catch {
      setProblem('Could not turn on notifications. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div role="region" aria-label="Notifications on this device" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-info/25 bg-info-bg px-3 py-2.5 text-sm text-info print:hidden">
      <Icon name="bell" className="size-4.5" />
      <p className="min-w-0 flex-1">
        {pushPromptText(audience)}
        {problem && <span className="block text-critical">{problem}</span>}
      </p>
      <Button variant="primary" size="sm" loading={busy} onClick={() => void turnOn()}>
        Turn on
      </Button>
      <Button variant="plain" size="sm" onClick={close} disabled={busy}>
        Not now
      </Button>
    </div>
  )
}

/** User-menu switches: which categories this device receives. */
export function NotificationSwitches({ audience, className, state }: { audience: NotificationAudience; className: string; state?: PushState }) {
  const live = usePushState()
  const { status, categories } = state ?? live
  const [busy, setBusy] = useState<NotificationCategory | null>(null)
  if (status === 'unknown' || status === 'unavailable') return null
  const flip = async (category: NotificationCategory, on: boolean) => {
    setBusy(category)
    try {
      await setPushCategory(category, on)
    } catch {
      await refreshPushState().catch(() => undefined)
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="border-t border-line pt-1.5 mt-1.5">
      <p className="px-3 pb-1 text-xs text-ink/60">
        Notifications on this device
        {status === 'blocked' && <span className="block">Blocked in browser settings</span>}
      </p>
      <ul>
        {audienceCategories(audience).map((c) => {
          const on = status === 'on' && categories.includes(c)
          return (
            <li key={c}>
              <button type="button" role="switch" aria-checked={on} className={className} onClick={() => void flip(c, !on)} disabled={busy !== null || status === 'blocked'}>
                {busy === c ? <Spinner /> : <Icon name="bell" className="size-4 text-ink/60" />}
                <span className="flex-1">{CATEGORY_LABELS[c]}</span>
                <span className="text-xs font-semibold text-ink/70">{on ? 'On' : 'Off'}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
