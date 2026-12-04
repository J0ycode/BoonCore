import { request } from './api.ts'
import { formatPaise } from './format.ts'

/** The POS Stock page and shop notifications: /api/admin/pos/stock, always scoped to one shop. */

export type StockVariant = { id: number; sku: string; barcode: string | null; label: string; product: { id: number; name: string } }
export type ShopLevel = {
  id: number
  quantity: number
  lowStockThreshold: number
  low: boolean
  variant: StockVariant & { product: { id: number; name: string; category: { id: number; name: string } } }
}
export type Paged<T> = { items: T[]; total: number; page: number; pageSize: number }
export type Category = { id: number; name: string }
export type Overview = { incoming: number; toSend: number; requests: number; picks: number }

export type TransferItem = { id: number; qty: number; receivedQty: number | null; variant: StockVariant }
export type ShopTransfer = {
  id: number
  number: string
  status: 'SENT' | 'RECEIVED'
  note: string | null
  sentAt: string | null
  receivedAt: string | null
  receiveNote: string | null
  fromLocation: { id: number; name: string }
  request: { id: number; number: string } | null
  receivedBy: { id: number; name: string } | null
  items: TransferItem[]
}

export type RequestStatus = 'OPEN' | 'APPROVED' | 'PARTIAL' | 'DECLINED' | 'CANCELLED' | 'FULFILLED'
export type StockRequest = {
  id: number
  number: string
  type: 'SHOP_REQUEST' | 'RETURN_REQUEST'
  status: RequestStatus
  note: string | null
  decisionNote: string | null
  createdAt: string
  decidedAt: string | null
  fromLocation: { id: number; name: string; code: string }
  toLocation: { id: number; name: string; code: string }
  createdBy: { id: number; name: string } | null
  decidedBy: { id: number; name: string } | null
  lines: { id: number; qty: number; sentQty: number; variant: StockVariant }[]
  transfers: { id: number; number: string; status: string }[]
}
export type RequestLists = { open: StockRequest[]; recent: StockRequest[] }

export type PickLine = {
  orderItemId: number
  productName: string
  variantLabel: string
  sku: string
  barcode: string | null
  qty: number
  pickedAt: string | null
  pickedBy: string | null
  handedOverAt: string | null
  handedOverBy: string | null
}
export type PickOrder = { orderNo: string; status: string; createdAt: string; lines: PickLine[] }

export type StockNotification = { id: number; createdAt: string; kind: string; summary: string; link: string | null; readAt: string | null }
export type StockNotifications = { unread: number; items: StockNotification[] }

export const stockKey = (shopId: number) => ['pos', 'stock', shopId] as const

const qs = (params: Record<string, string | number | boolean | undefined>) => {
  const search = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '' && v !== false) search.set(k, String(v))
  return search.toString()
}

export const fetchShopLevels = (locationId: number, f: { q?: string; categoryId?: number; lowOnly?: boolean; page: number }) =>
  request<Paged<ShopLevel>>('GET', `/pos/stock/levels?${qs({ locationId, q: f.q, categoryId: f.categoryId, lowOnly: f.lowOnly, page: f.page, pageSize: 50 })}`)
export const fetchStockCategories = () => request<{ items: Category[] }>('GET', '/pos/stock/categories').then((r) => r.items)
export const fetchOverview = (locationId: number) => request<Overview>('GET', `/pos/stock/overview?locationId=${locationId}`)
export const fetchIncoming = (locationId: number) =>
  request<{ open: ShopTransfer[]; recent: ShopTransfer[] }>('GET', `/pos/stock/incoming?locationId=${locationId}`)
export const receiveTransfer = (locationId: number, id: number, lines: { itemId: number; receivedQty: number }[], note: string) =>
  request<{ id: number; number: string; short: number }>('POST', `/pos/stock/transfers/${id}/receive`, { locationId, lines, note: note.trim() || null })
export const fetchPicks = (locationId: number) => request<{ items: PickOrder[] }>('GET', `/pos/stock/picks?locationId=${locationId}`).then((r) => r.items)
export const markPick = (locationId: number, orderItemId: number, step: 'picked' | 'handed-over') =>
  request('POST', `/pos/stock/picks/${orderItemId}/${step}`, { locationId })
export const fetchMyRequests = (locationId: number) => request<RequestLists>('GET', `/pos/stock/requests?locationId=${locationId}`)
export const createRequest = (locationId: number, lines: { variantId: number; qty: number }[], note: string) =>
  request<StockRequest>('POST', '/pos/stock/requests', { locationId, lines, note: note.trim() || null })
export const cancelRequest = (locationId: number, id: number) => request('POST', `/pos/stock/requests/${id}/cancel`, { locationId })
export const fetchReturns = (locationId: number) => request<RequestLists>('GET', `/pos/stock/returns?locationId=${locationId}`)
export const sendReturn = (locationId: number, id: number, lines: { lineId: number; qty: number }[], note: string) =>
  request('POST', `/pos/stock/returns/${id}/send`, { locationId, lines, note: note.trim() || null })
export const declineReturn = (locationId: number, id: number, reason: string) =>
  request('POST', `/pos/stock/returns/${id}/decline`, { locationId, reason: reason.trim() })
export const fetchStockNotifications = (locationId: number) =>
  request<StockNotifications>('GET', `/pos/stock/notifications?locationId=${locationId}`)
export const markStockNotificationRead = (locationId: number, id: number) =>
  request('POST', `/pos/stock/notifications/${id}/read?locationId=${locationId}`)
export const markAllStockNotificationsRead = (locationId: number) =>
  request('POST', `/pos/stock/notifications/read-all?locationId=${locationId}`)

// ---------------------------------------------------------------- Pure helpers (tested)

export const STOCK_TABS = ['stock', 'incoming', 'send', 'picks', 'requests'] as const
export type StockTab = (typeof STOCK_TABS)[number]
export const stockTab = (value: string | null): StockTab => (STOCK_TABS as readonly string[]).includes(value ?? '') ? (value as StockTab) : 'stock'

/** Clamps a typed quantity to 0..max; anything unreadable is 0. */
export function clampQty(value: string | number, max: number): number {
  const n = typeof value === 'number' ? value : Number.parseInt(value, 10)
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.min(Math.floor(n), max)
}

/** Receive payload from the edited quantities (unedited lines arrived in full), and how many pieces are short. */
export function receivePlan(items: Pick<TransferItem, 'id' | 'qty'>[], edits: Record<number, number>) {
  const lines = items.map((i) => ({ itemId: i.id, receivedQty: clampQty(edits[i.id] ?? i.qty, i.qty) }))
  const short = items.reduce((s, i, n) => s + i.qty - lines[n].receivedQty, 0)
  return { lines, short }
}

/** Send payload for a return request: requested qty unless edited, never more than requested or on hand. */
export function sendPlan(lines: { id: number; qty: number }[], edits: Record<number, number>, onHand: Record<number, number> = {}) {
  const out = lines.map((l) => ({ lineId: l.id, qty: clampQty(edits[l.id] ?? Math.min(l.qty, onHand[l.id] ?? l.qty), l.qty) }))
  return { lines: out, total: out.reduce((s, l) => s + l.qty, 0) }
}

/** Suggested request qty for a low-stock size: back up to twice its threshold, at least 1. */
export const suggestedQty = (level: Pick<ShopLevel, 'quantity' | 'lowStockThreshold'>) =>
  Math.max(1, level.lowStockThreshold * 2 - level.quantity)

export type PickStep = 'picked' | 'handed-over' | null
/** The next pick step for a line, or null once handed over. */
export const nextPickStep = (line: Pick<PickLine, 'pickedAt' | 'handedOverAt'>): PickStep =>
  line.handedOverAt ? null : line.pickedAt ? 'handed-over' : 'picked'

export const requestStatusLabel: Record<RequestStatus, string> = {
  OPEN: 'Waiting',
  APPROVED: 'Sent',
  PARTIAL: 'Partly sent',
  DECLINED: 'Declined',
  CANCELLED: 'Cancelled',
  FULFILLED: 'Received',
}

export const unreadBadge = (n: number) => (n <= 0 ? null : n > 9 ? '9+' : String(n))

/** One saved shelf count (a STOCK_VERIFICATION movement). delta = counted minus the system quantity at save time. */
export type Verification = {
  id: number
  variantId: number
  delta: number
  note: string | null
  createdAt: string
  user: { id: number; name: string } | null
  variant: { sku: string; label: string; product: { name: string } }
}

export const verificationsKey = (locationId: number) => ['pos', 'stock-verifications', locationId] as const
export const fetchVerifications = (locationId: number) =>
  request<{ items: Verification[] }>('GET', `/pos/stock-verifications?locationId=${locationId}`).then((r) => r.items)
export const saveVerification = (body: { locationId: number; variantId: number; counted: number }) =>
  request<{ movement: Verification; system: number; counted: number; delta: number }>('POST', '/pos/stock-verifications', body)

/** A count needs a second confirm when it moves stock by more than 10 units or more than half the system quantity. */
export const isLargeDifference = (system: number, counted: number) => {
  const diff = Math.abs(counted - system)
  return diff > 10 || (diff > 0 && (system <= 0 || diff / system > 0.5))
}

export type VerifyStatus = 'all' | 'verified' | 'unverified' | 'difference' | 'matching'
export type VerifyStockLevel = 'all' | 'in' | 'zero' | 'negative' | 'low'
export type VerifyDiff = 'all' | 'plus' | 'minus'
export type VerifySort = 'name' | 'quantity' | 'verified' | 'difference'
export type VerifyFilters = {
  since: string
  status: VerifyStatus
  q: string
  categoryId?: number
  stock: VerifyStockLevel
  diff: VerifyDiff
  sort: VerifySort
  page: number
}
export type VerifyItem = {
  variantId: number
  sku: string
  barcode: string | null
  label: string
  /** MRP in paise; null when not set. */
  mrp: number | null
  /** Selling price in paise. */
  price: number
  productName: string
  categoryName: string
  quantity: number
  lowStockThreshold: number
  delta: number | null
  verifiedAt: string | null
  verifiedBy: string | null
}
export type VerifyItemsPage = Paged<VerifyItem> & {
  since: string
  summary: { total: number; verified: number; unverified: number; difference: number }
}

/** "MRP ₹x", or the selling price when the size has no MRP. */
export const mrpText = (mrp: number | null, price: number) => (mrp != null ? `MRP ${formatPaise(mrp)}` : `Price ${formatPaise(price)}`)

export const verifyItemsKey = (locationId: number) => ['pos', 'stock-verification-items', locationId] as const
export function fetchVerifyItems(locationId: number, f: VerifyFilters) {
  const p = new URLSearchParams({ locationId: String(locationId), since: f.since, status: f.status, stock: f.stock, diff: f.diff, sort: f.sort, page: String(f.page) })
  if (f.q.trim()) p.set('q', f.q.trim())
  if (f.categoryId) p.set('categoryId', String(f.categoryId))
  return request<VerifyItemsPage>('GET', `/pos/stock-verifications/items?${p}`)
}

/** YYYY-MM-DD in IST for a date picker value. */
export const istYmd = (at = new Date()) => new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10)
/** Quick picks for "Verified since": today, Monday of this week, 1st of this month (all IST). */
export function sinceQuickPicks(at = new Date()) {
  const today = istYmd(at)
  const d = new Date(`${today}T00:00:00Z`)
  const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10)
  return { today, week: monday, month: `${today.slice(0, 8)}01` }
}
