/** Staff notifications (sales, sign-ins, security) for DEVELOPER and OWNER: API calls, push subscription, shared state. */

const API = '/api/admin/notifications'

export type NotificationCategory = 'SALE' | 'LOGIN' | 'SECURITY'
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

export const CATEGORY_LABELS: Record<NotificationCategory, string> = { SALE: 'Sales', LOGIN: 'Sign-ins', SECURITY: 'Security' }

/** The categories an audience may see, in display order. */
export const audienceCategories = (audience: NotificationAudience): NotificationCategory[] =>
  audience === 'developer' ? ['SALE', 'LOGIN', 'SECURITY'] : ['SALE', 'LOGIN']

/** Filter chips: "All" plus one per category, each with its unread count. */
export function notificationChips(audience: NotificationAudience, unreadByCategory: StaffNotifications['unreadByCategory']) {
  const cats = audienceCategories(audience)
  const total = cats.reduce((sum, c) => sum + (unreadByCategory[c] ?? 0), 0)
  return [
    { id: 'ALL' as const, label: 'All', unread: total },
    ...cats.map((c) => ({ id: c, label: CATEGORY_LABELS[c], unread: unreadByCategory[c] ?? 0 })),
  ]
}

/** Where a notification opens in the ops app. */
export function notificationHref(n: Pick<StaffNotification, 'category' | 'kind'>, opsOrigin: string) {
  if (n.category === 'SECURITY') return `${opsOrigin}/dashboard?severity=SECURITY`
  if (n.category === 'LOGIN') return `${opsOrigin}/dashboard?category=auth`
  return `${opsOrigin}/dashboard?category=${n.kind === 'pos-sale' ? 'pos' : 'orders'}`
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
    ? 'Get sales, sign-in and security notifications on this device?'
    : 'Get sales and sign-in notifications on this device?'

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

/** This device's push subscription endpoint, or null. Sent with sign-out so the server forgets the device. */
export async function currentPushEndpoint(): Promise<string | null> {
  try {
    return (await (await registration())?.pushManager.getSubscription())?.endpoint ?? null
  } catch {
    return null
  }
}

/** on: this device is registered. off: it could be. blocked: the browser denied notifications. unavailable: no push. */
export type PushStatus = 'unknown' | 'on' | 'off' | 'blocked' | 'unavailable'
export type PushState = { status: PushStatus; categories: NotificationCategory[] }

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

export async function refreshPushState(): Promise<PushState> {
  const reg = await registration().catch(() => null)
  if (!reg) return setState({ status: 'unavailable', categories: [] })
  if (Notification.permission === 'denied') return setState({ status: 'blocked', categories: [] })
  const sub = await reg.pushManager.getSubscription().catch(() => null)
  if (!sub) return setState({ status: 'off', categories: [] })
  const device = await call<{ subscribed: boolean; categories: NotificationCategory[] }>('POST', '/push/device', { endpoint: sub.endpoint })
  return setState(device.subscribed ? { status: 'on', categories: device.categories } : { status: 'off', categories: [] })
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
  const saved = await call<{ categories: NotificationCategory[] }>('POST', '/push/subscribe', { ...sub.toJSON(), categories })
  return setState({ status: 'on', categories: saved.categories })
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
  const saved = await call<{ categories: NotificationCategory[] }>('PUT', '/push/device', { endpoint, categories: next })
  return setState({ status: 'on', categories: saved.categories })
}
