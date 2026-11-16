import { request } from './api.ts'

/** One active shop as the signed-in shop staff member sees it in the shop picker. */
export type MyShopAccess = {
  id: number
  name: string
  code: string
  assigned: boolean
  /** An approved request valid now. */
  grant: { id: number; validUntil: string | null } | null
  pending: { id: number; note: string; requestedHours: number | null; createdAt: string } | null
  /** Today's latest refusal or ending, shown until they ask again. */
  lastDecision: { status: 'DENIED' | 'EXPIRED' | 'REVOKED' | 'CANCELLED'; decisionNote: string | null } | null
}

export const shopAccessQueryKey = ['pos', 'access-requests'] as const

export const fetchMyShopAccess = async () => (await request<{ items: MyShopAccess[] }>('GET', '/pos/access-requests')).items
/** hours: 1-12, or null for today only (until 23:59 IST). */
export const requestShopAccess = (locationId: number, note: string, hours: number | null) =>
  request<{ request: { id: number } }>('POST', '/pos/access-requests', { locationId, note, hours })
export const cancelShopAccess = (id: number) => request<void>('POST', `/pos/access-requests/${id}/cancel`)

export const durationText = (hours: number | null) => (hours ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : 'today only')

/** Shops the user cannot use yet: neither assigned nor granted. */
export const requestableShops = (items: MyShopAccess[]) => items.filter((s) => !s.assigned && !s.grant)

/** A key that changes whenever the set of usable shops changes, so the shop list can be refreshed on approval. */
export const accessKey = (items: MyShopAccess[]) =>
  items
    .filter((s) => s.assigned || s.grant)
    .map((s) => s.id)
    .join(',')

export const decisionText = (d: NonNullable<MyShopAccess['lastDecision']>) => {
  const what = { DENIED: 'Request denied', EXPIRED: 'Access ended', REVOKED: 'Access revoked', CANCELLED: 'Request withdrawn' }[d.status]
  return d.decisionNote ? `${what}: ${d.decisionNote}` : what
}
