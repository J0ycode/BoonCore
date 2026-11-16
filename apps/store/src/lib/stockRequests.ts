import { request } from './api.ts'
import type { Page, VariantRef } from './inventory.ts'

/** Shop requests, return requests and the store's stock notifications: /api/admin/stock-requests. */

export type RequestStatus = 'OPEN' | 'APPROVED' | 'PARTIAL' | 'DECLINED' | 'CANCELLED' | 'FULFILLED'
export type RequestType = 'SHOP_REQUEST' | 'RETURN_REQUEST'
type LocationRef = { id: number; name: string; code: string; type: string }
export type StockRequest = {
  id: number
  number: string
  type: RequestType
  status: RequestStatus
  note: string | null
  decisionNote: string | null
  createdAt: string
  decidedAt: string | null
  fromLocation: LocationRef
  toLocation: LocationRef
  createdBy: { id: number; name: string } | null
  decidedBy: { id: number; name: string } | null
  lines: { id: number; qty: number; sentQty: number; variant: VariantRef & { barcode?: string | null } }[]
  transfers: { id: number; number: string; status: string }[]
}
export type StoreNotification = { id: number; createdAt: string; kind: string; summary: string; link: string | null; readAt: string | null }

export const stockRequestsKey = ['admin', 'stock-requests'] as const
export const storeNotificationsKey = ['admin', 'stock-requests', 'notifications'] as const

export const fetchStockRequests = (params: { type?: RequestType; status?: RequestStatus; page?: number }) => {
  const search = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined) search.set(k, String(v))
  return request<Page<StockRequest>>('GET', `/stock-requests?${search}`)
}
export const approveRequest = (id: number, input: { sourceLocationId?: number; lines: { lineId: number; qty: number }[]; note?: string }) =>
  request<{ id: number; status: RequestStatus; transfer: { id: number; number: string } }>('POST', `/stock-requests/${id}/approve`, input)
export const declineRequest = (id: number, reason: string) => request('POST', `/stock-requests/${id}/decline`, { reason: reason.trim() })
export const cancelReturnRequest = (id: number) => request('POST', `/stock-requests/${id}/cancel`)
export const createReturnRequest = (input: { fromLocationId: number; toLocationId: number; note?: string; lines: { variantId: number; qty: number }[] }) =>
  request<StockRequest>('POST', '/stock-requests/returns', input)
export const fetchStoreNotifications = () => request<{ unread: number; items: StoreNotification[] }>('GET', '/stock-requests/notifications')
export const markStoreNotificationRead = (id: number) => request('POST', `/stock-requests/notifications/${id}/read`)
export const markAllStoreNotificationsRead = () => request('POST', '/stock-requests/notifications/read-all')

/** Approve payload: requested qty unless edited, clamped to 0..requested. `total` 0 means nothing to send. */
export function approvePlan(lines: { id: number; qty: number }[], edits: Record<number, string>) {
  const out = lines.map((l) => {
    const raw = edits[l.id]
    const n = raw === undefined ? l.qty : Number.parseInt(raw, 10)
    return { lineId: l.id, qty: Number.isFinite(n) ? Math.min(Math.max(n, 0), l.qty) : 0 }
  })
  const total = out.reduce((s, l) => s + l.qty, 0)
  const full = out.every((l, n) => l.qty === lines[n].qty)
  return { lines: out, total, full }
}

/** Nav label with the unread count, e.g. "Notifications (3)"; capped at 99+. */
export const notificationsNavLabel = (unread: number) => (unread > 0 ? `Notifications (${unread > 99 ? '99+' : unread})` : 'Notifications')

export const requestStatusLabel: Record<RequestStatus, string> = {
  OPEN: 'Open',
  APPROVED: 'Sent',
  PARTIAL: 'Partly sent',
  DECLINED: 'Declined',
  CANCELLED: 'Cancelled',
  FULFILLED: 'Received',
}
