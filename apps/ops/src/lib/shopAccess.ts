import { request, type StaffRole } from './api.ts'

export type ShopAccessStatus = 'PENDING' | 'APPROVED' | 'DENIED' | 'EXPIRED' | 'CANCELLED'
export type ShopAccessView = 'pending' | 'active' | 'history'

export type ShopAccessRequest = {
  id: number
  note: string
  /** Hours asked for; null means today only (until 23:59 IST). */
  requestedHours: number | null
  status: ShopAccessStatus
  createdAt: string
  decidedAt: string | null
  decisionNote: string | null
  validFrom: string | null
  validUntil: string | null
  revokedAt: string | null
  location: { id: number; name: string; code: string }
  user: { id: number; name: string; username: string; role: StaffRole }
  assignedShops: { id: number; name: string }[]
  decidedBy: string | null
  revokedBy: string | null
}

export const shopAccessQueryKey = ['ops', 'shop-access'] as const

export const fetchShopAccess = async (view: ShopAccessView) =>
  (await request<{ items: ShopAccessRequest[] }>('GET', `/shop-access?view=${view}`)).items
export const approveShopAccess = (id: number, hours: number | null, note: string) =>
  request<{ validUntil: string }>('POST', `/shop-access/${id}/approve`, { hours, note })
export const denyShopAccess = (id: number, reason: string) => request<void>('POST', `/shop-access/${id}/deny`, { reason })
export const revokeShopAccess = (id: number, reason: string) => request<void>('POST', `/shop-access/${id}/revoke`, { reason })

/** "Today only" or "3 hours". */
export const durationText = (hours: number | null) => (hours ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : 'Today only')

/** History label: revoked grants are stored as CANCELLED with revokedAt; an APPROVED row past its end has expired. */
export function historyLabel(r: Pick<ShopAccessRequest, 'status' | 'revokedAt' | 'validUntil'>, now = Date.now()) {
  if (r.revokedAt) return 'Revoked'
  if (r.status === 'APPROVED') return r.validUntil && Date.parse(r.validUntil) > now ? 'Active' : 'Expired'
  return { PENDING: 'Pending', DENIED: 'Denied', EXPIRED: 'Expired', CANCELLED: 'Withdrawn', APPROVED: 'Approved' }[r.status]
}
