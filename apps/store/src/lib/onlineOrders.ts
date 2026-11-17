import { request } from './api.ts'

export type FulfilStatus = 'PAID' | 'PACKED'

export type OnlineOrderRow = {
  orderNo: string
  status: FulfilStatus
  paidAt: string | null
  createdAt: string
  shipName: string
  shipCity: string
  shipPincode: string
  giftWrap: boolean
  units: number
  lines: number
}

export type PickItem = {
  id: number
  productName: string
  variantLabel: string
  sku: string
  qty: number
  barcode: string | null
  image: string | null
  locations: { name: string; qty: number }[]
}

export type PickOrder = {
  orderNo: string
  status: 'PAID' | 'PACKED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | 'PENDING_PAYMENT' | 'EXPIRED'
  paidAt: string | null
  createdAt: string
  shipName: string
  shipPhone: string
  shipLine1: string
  shipLine2: string | null
  shipLandmark: string | null
  shipCity: string
  shipState: string
  shipPincode: string
  giftWrap: boolean
  giftNote: string | null
  shipment: { courier: string; trackingNo: string | null; trackingUrl: string | null; shippedAt: string } | null
  items: PickItem[]
}

export type ShipInput = { courier: string; trackingNo: string; trackingUrl?: string }

export const onlineOrdersKey = ['online-orders'] as const

export const fetchOnlineOrders = (status?: FulfilStatus) =>
  request<{ items: OnlineOrderRow[] }>('GET', `/fulfilment${status ? `?status=${status}` : ''}`)
export const fetchPickOrder = async (orderNo: string) =>
  (await request<{ order: PickOrder }>('GET', `/fulfilment/${encodeURIComponent(orderNo)}`)).order
export const markPacked = async (orderNo: string) =>
  (await request<{ order: PickOrder }>('POST', `/fulfilment/${encodeURIComponent(orderNo)}/packed`)).order
export const markShipped = async (orderNo: string, input: ShipInput) =>
  (await request<{ order: PickOrder }>('POST', `/fulfilment/${encodeURIComponent(orderNo)}/shipped`, input)).order
/** Opens in a new tab; the browser's PDF viewer prints it. */
export const packingSlipUrl = (orderNo: string) => `/api/admin/fulfilment/${encodeURIComponent(orderNo)}/packing-slip.pdf`

/**
 * A scan (barcode or typed SKU) ticks one more unit of the matching line. Returns the new counts and which line matched,
 * or null when nothing on the order matches or that line is already fully picked.
 */
export function applyScan(items: PickItem[], picked: Record<number, number>, code: string) {
  const value = code.trim().toLowerCase()
  if (!value) return null
  const matches = items.filter((i) => i.barcode?.toLowerCase() === value || i.sku.toLowerCase() === value)
  const line = matches.find((i) => (picked[i.id] ?? 0) < i.qty)
  if (!line) return { matched: matches.length > 0, item: null, picked }
  return { matched: true, item: line, picked: { ...picked, [line.id]: (picked[line.id] ?? 0) + 1 } }
}

export const allPicked = (items: PickItem[], picked: Record<number, number>) => items.every((i) => (picked[i.id] ?? 0) >= i.qty)
