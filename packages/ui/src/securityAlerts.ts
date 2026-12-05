/**
 * Staff notifications (sales, sign-ins, security, approval requests) for DEVELOPER and OWNER: API calls, push
 * subscription, shared state.
 */

const API = '/api/admin/notifications'

export type NotificationCategory = 'SALE' | 'LOGIN' | 'SECURITY' | 'APPROVAL' | 'DAY_CLOSE'
/** Who is signed in: developers also get security alerts; owners never see them. */
export type NotificationAudience = 'developer' | 'owner'

export type StaffNotification = {
  id: number
  createdAt: string
  category: NotificationCategory
  kind: string
  summary: string
  app: string
  readAt: string | null
}
export type StaffNotifications = {
  unread: number
  unreadByCategory: Partial<Record<NotificationCategory, number>>
  categories: NotificationCategory[]
  items: StaffNotification[]
  opsOrigin: string
}

export const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  SALE: 'Sales',
  LOGIN: 'Sign-ins',
  SECURITY: 'Security',
  APPROVAL: 'Approvals',
  DAY_CLOSE: 'Day close',
}

/** The categories an audience may see, in display order. */
export const audienceCategories = (audience: NotificationAudience): NotificationCategory[] =>
  audience === 'developer' ? ['SALE', 'LOGIN', 'SECURITY', 'APPROVAL', 'DAY_CLOSE'] : ['SALE', 'LOGIN', 'APPROVAL', 'DAY_CLOSE']

/** Filter chips: "All" plus one per category, each with its unread count. */
export function notificationChips(audience: NotificationAudience, unreadByCategory: StaffNotifications['unreadByCategory']) {
  const cats = audienceCategories(audience)
  const total = cats.reduce((sum, c) => sum + (unreadByCategory[c] ?? 0), 0)
  return [
    { id: 'ALL' as const, label: 'All', unread: total },
    ...cats.map((c) => ({ id: c, label: CATEGORY_LABELS[c], unread: unreadByCategory[c] ?? 0 })),
  ]
}

/** SALE notifications raised by the shop till; they open on the POS tab. */
const POS_KINDS = new Set(['pos-sale', 'pos-withdrawal', 'pos-damaged-refund', 'pos-return'])

/** Where a notification opens in the ops app. */
export function notificationHref(n: Pick<StaffNotification, 'category' | 'kind'>, opsOrigin: string) {
  if (n.category === 'SECURITY') return `${opsOrigin}/dashboard?severity=SECURITY`
  if (n.category === 'LOGIN') return `${opsOrigin}/dashboard?category=auth`
  if (n.category === 'APPROVAL') return `${opsOrigin}/shop-access`
  if (n.category === 'DAY_CLOSE') return `${opsOrigin}/reports/day-close`
  return `${opsOrigin}/dashboard?category=${POS_KINDS.has(n.kind) ? 'pos' : 'orders'}`
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`Notifications API ${res.status}`)
  return (res.status === 204 ? undefined : await res.json()) as T
}

export const fetchNotifications = (category?: NotificationCategory) =>
  call<StaffNotifications>('GET', category ? `?category=${category}` : '')
export const markNotificationRead = (id: number) => call<void>('POST', `/${id}/read`)
export const markAllNotificationsRead = (category?: NotificationCategory) =>
  call<void>('POST', `/read-all${category ? `?category=${category}` : ''}`)

/** Badge text for the bell: nothing when all read, "9+" past nine. */
export const unreadBadge = (unread: number) => (unread <= 0 ? null : unread > 9 ? '9+' : String(unread))
export const bellLabel = (unread: number) => (unread > 0 ? `Notifications, ${unread} unread` : 'Notifications')

/** The one-time offer's wording: owners are never told about security alerts. */
export const pushPromptText = (audience: NotificationAudience) =>
  audience === 'developer'
    ? 'Get sales, sign-in, approval and security notifications on this device?'
    : 'Get sales, sign-in and approval notifications on this device?'

export const PUSH_PROMPT_KEY = 'boon.notificationsPushPrompt'

/** Whether this device's notification prompt was dismissed. Storage may be blocked (private mode). */
export function isPushPromptDismissed(storage: Pick<Storage, 'getItem'> | null = globalThis.localStorage ?? null): boolean {
  try {
    return storage?.getItem(PUSH_PROMPT_KEY) === 'dismissed'
  } catch {
    return false
  }
}

export function dismissPushPrompt(storage: Pick<Storage, 'setItem'> | null = globalThis.localStorage ?? null) {
  try {
    storage?.setItem(PUSH_PROMPT_KEY, 'dismissed')
  } catch {
    // Blocked storage: the prompt comes back next visit, which is harmless.
  }
}

/** The category list after flipping one switch. */
export const toggleCategory = (current: NotificationCategory[], category: NotificationCategory, on: boolean) =>
  on ? [...new Set([...current, category])] : current.filter((c) => c !== category)

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
}

/** VAPID public key (base64url) to the bytes PushManager.subscribe expects. */
export function vapidKeyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)
  return bytes
}

async function registration() {
  return pushSupported() ? ((await navigator.serviceWorker.getRegistration()) ?? null) : null
}

/** This device's push subscription endpoint, or null. */
export async function currentPushEndpoint(): Promise<string | null> {
  try {
    return (await (await registration())?.pushManager.getSubscription())?.endpoint ?? null
  } catch {
    return null
  }
}

/** Phones (the installed web app) keep notifications after sign-out; computers get them only while signed in. */
export type DeviceClass = 'MOBILE' | 'DESKTOP'
type NavigatorLike = { userAgent: string; maxTouchPoints?: number; userAgentData?: { mobile?: boolean } }

export function detectDeviceClass(nav: NavigatorLike | undefined = typeof navigator === 'undefined' ? undefined : navigator): DeviceClass {
  if (!nav) return 'DESKTOP'
  if (typeof nav.userAgentData?.mobile === 'boolean' && nav.userAgentData.mobile) return 'MOBILE'
  if (/Android|iPhone|iPad|iPod|Mobile/.test(nav.userAgent)) return 'MOBILE'
  // iPadOS reports a desktop Mac user agent; only the touch screen gives it away.
  if (/Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1) return 'MOBILE'
  return 'DESKTOP'
}

export const deviceClassText = (deviceClass: DeviceClass) =>
  deviceClass === 'MOBILE' ? 'This phone keeps notifications after logout' : 'This computer gets notifications only while signed in'

/** iPhone/iPad Safari outside the installed web app, where iOS offers no web push at all. */
export function needsHomeScreenForPush(
  nav: NavigatorLike | undefined = typeof navigator === 'undefined' ? undefined : navigator,
  standalone: boolean = typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true),
): boolean {
  if (!nav) return false
  const ios = /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1)
  return ios && !standalone
}

export const HOME_SCREEN_PUSH_TEXT = 'Add Boon Baby to your Home Screen to get notifications on this iPhone.'

/** The endpoint to send with sign-out: computers only, so a phone's installed web app keeps its notifications. */
export async function signOutPushEndpoint(): Promise<string | null> {
  return detectDeviceClass() === 'DESKTOP' ? currentPushEndpoint() : null
}

/** Login-page "Turn off notifications on this device": works signed out, then unsubscribes the browser. */
export async function forgetThisDevice(): Promise<void> {
  const sub = await (await registration())?.pushManager.getSubscription()
  if (!sub) return
  await fetch(`${API}/push/subscribe-by-endpoint`, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: sub.endpoint }),
  })
  await sub.unsubscribe()
  setState({ status: 'off', categories: [] })
}

/** on: this device is registered. off: it could be. blocked: the browser denied notifications. unavailable: no push. */
export type PushStatus = 'unknown' | 'on' | 'off' | 'blocked' | 'unavailable'
export type PushState = { status: PushStatus; categories: NotificationCategory[]; deviceClass?: DeviceClass }

let state: PushState = { status: 'unknown', categories: [] }
const listeners = new Set<() => void>()
const setState = (next: PushState): PushState => {
  state = next
  for (const l of listeners) l()
  return next
}
export const getPushState = () => state
export function subscribePushState(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

type DeviceReply = { categories: NotificationCategory[]; deviceClass: DeviceClass }
let refreshing: Promise<PushState> | null = null

/**
 * Reads this device's state and pings the server with its endpoint, so a computer receives until this session ends.
 * Runs when the signed-in app loads (also right after sign-in); concurrent callers share one request.
 */
export function refreshPushState(): Promise<PushState> {
  refreshing ??= (async () => {
    const reg = await registration().catch(() => null)
    if (!reg) return setState({ status: 'unavailable', categories: [] })
    if (Notification.permission === 'denied') return setState({ status: 'blocked', categories: [] })
    const sub = await reg.pushManager.getSubscription().catch(() => null)
    if (!sub) return setState({ status: 'off', categories: [] })
    try {
      const device = await call<DeviceReply>('PUT', '/push/device', { endpoint: sub.endpoint, deviceClass: detectDeviceClass() })
      return setState({ status: 'on', categories: device.categories, deviceClass: device.deviceClass })
    } catch {
      // 404: this browser's subscription belongs to no one here (or another account); it can be turned on again.
      return setState({ status: 'off', categories: [] })
    }
  })().finally(() => {
    refreshing = null
  })
  return refreshing
}

/** Asks for permission (call from a click), subscribes and registers the device with the chosen categories. */
export async function enablePush(categories?: NotificationCategory[]): Promise<PushState> {
  const reg = await registration()
  if (!reg) return setState({ status: 'unavailable', categories: [] })
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return setState({ status: permission === 'denied' ? 'blocked' : 'off', categories: [] })
  const { publicKey } = await call<{ publicKey: string | null }>('GET', '/push/public-key')
  if (!publicKey) return setState({ status: 'unavailable', categories: [] })
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKeyBytes(publicKey) }))
  const saved = await call<DeviceReply>('POST', '/push/subscribe', { ...sub.toJSON(), categories, deviceClass: detectDeviceClass() })
  return setState({ status: 'on', categories: saved.categories, deviceClass: saved.deviceClass })
}

export async function disablePush(): Promise<PushState> {
  const sub = await (await registration())?.pushManager.getSubscription()
  if (sub) {
    await call<void>('DELETE', '/push/subscribe', { endpoint: sub.endpoint })
    await sub.unsubscribe()
  }
  return refreshPushState()
}

/** Turns one category on or off for this device; the last one off unsubscribes, the first one on subscribes. */
export async function setPushCategory(category: NotificationCategory, on: boolean): Promise<PushState> {
  if (state.status !== 'on') return on ? enablePush([category]) : state
  const next = toggleCategory(state.categories, category, on)
  if (!next.length) return disablePush()
  const endpoint = await currentPushEndpoint()
  if (!endpoint) return refreshPushState()
  const saved = await call<DeviceReply>('PUT', '/push/device', { endpoint, categories: next })
  return setState({ status: 'on', categories: saved.categories, deviceClass: saved.deviceClass })
}
