import { request } from './api.ts'

export type OrderStatus = 'PENDING_PAYMENT' | 'PAID' | 'PACKED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | 'EXPIRED'
export type OrderChannel = 'ONLINE' | 'POS'
export type MessageTemplateKey = 'ORDER_CONFIRMED' | 'PACKED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | 'POS_RECEIPT'

export type OrderListItem = {
  orderNo: string
  status: OrderStatus
  channel: OrderChannel
  shipName: string
  shipPhone: string
  shipCity: string
  total: number
  createdAt: string
  paidAt: string | null
  itemCount: number
  /** POS bills only: the cashier and the staff member who helped. Online orders have null for both. */
  cashierName: string | null
  assistedByName: string | null
}

export type OrderPage = { items: OrderListItem[]; total: number; page: number; pageSize: number }

export type OrderItem = {
  id: number
  variantId: number | null
  productId: number | null
  productName: string
  variantLabel: string
  sku: string
  price: number
  mrp: number
  qty: number
  /** Where checkout took the stock, for picking. Null on orders from before pooled website stock. */
  pickFrom: { locationId: number; name: string; qty: number }[] | null
  /** Shop pick status per location, marked on the POS Stock page. */
  picks?: OrderPick[]
}

export type OrderPick = {
  locationId: number
  pickedAt: string | null
  handedOverAt: string | null
  pickedBy: { name: string } | null
  handedOverBy: { name: string } | null
}

/** "Picked by Asha", "Handed over by Ravi" or "Not picked yet" for one pick location of an order line. */
export function pickStatusText(pick: OrderPick | undefined): string {
  if (pick?.handedOverAt) return `Handed over${pick.handedOverBy ? ` by ${pick.handedOverBy.name}` : ''}`
  if (pick?.pickedAt) return `Picked${pick.pickedBy ? ` by ${pick.pickedBy.name}` : ''}`
  return 'Not picked yet'
}

export type MessageLog = {
  id: number
  templateKey: MessageTemplateKey
  status: 'SENT' | 'FAILED'
  userName: string | null
  sentAt: string
}

export type Order = {
  id: number
  orderNo: string
  /** POS bills only: the cashier and the staff member who helped. Online orders have null for both. */
  cashierName: string | null
  assistedByName: string | null
  status: OrderStatus
  channel: OrderChannel
  shipName: string
  shipPhone: string
  shipLine1: string
  shipLine2: string | null
  shipLandmark: string | null
  shipCity: string
  shipState: string
  shipPincode: string
  subtotal: number
  discount: number
  deliveryFee: number
  total: number
  couponCode: string | null
  giftWrap: boolean
  giftWrapFee: number
  giftNote: string | null
  paidAt: string | null
  cancelledReason: string | null
  internalNote: string | null
  createdAt: string
  customer: { id: number; name: string; phone: string; email: string | null }
  items: OrderItem[]
  payments: {
    id: number
    provider: string
    providerOrderId: string
    providerPaymentId: string | null
    status: 'PENDING' | 'SUCCESS' | 'FAILED'
    amount: number
    createdAt: string
  }[]
  events: { id: number; status: OrderStatus; createdAt: string }[]
  shipment: { courier: string; trackingNo: string | null; trackingUrl: string | null; shippedAt: string } | null
  invoice: { id: number; number: string; issuedAt: string } | null
  /** Manual refunds owed on this order (see the Refunds page). */
  refundTasks: { id: number; amount: number; reason: string; status: 'TODO' | 'DONE'; method: string | null; reference: string | null; doneAt: string | null; createdAt: string }[]
  messageLogs: MessageLog[]
  nextStatuses: OrderStatus[]
}

export type OrderFilters = {
  q?: string
  status?: OrderStatus
  channel?: OrderChannel
  from?: string
  to?: string
  page?: number
  pageSize?: number
}

export type StatusChange =
  | { status: 'PACKED' | 'DELIVERED' }
  | { status: 'SHIPPED'; courier: string; trackingNo?: string; trackingUrl?: string }
  | { status: 'CANCELLED'; reason: string }

export const ordersQueryKey = ['admin', 'orders'] as const
export const orderQueryKey = (orderNo: string) => ['admin', 'orders', 'detail', orderNo] as const

const orderPath = (orderNo: string) => `/orders/${encodeURIComponent(orderNo)}`

export function fetchOrders(filters: OrderFilters) {
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') qs.set(key, String(value))
  }
  const query = qs.toString()
  return request<OrderPage>('GET', query ? `/orders?${query}` : '/orders')
}

export const fetchOrder = async (orderNo: string) => (await request<{ order: Order }>('GET', orderPath(orderNo))).order

export const changeOrderStatus = async (orderNo: string, change: StatusChange) =>
  (await request<{ order: Order }>('POST', `${orderPath(orderNo)}/status`, change)).order

export const saveOrderNote = (orderNo: string, note: string) => request<void>('PATCH', `${orderPath(orderNo)}/note`, { note })

export const fetchOrderMessage = (orderNo: string, key: MessageTemplateKey) =>
  request<{ text: string; waUrl: string }>('GET', `${orderPath(orderNo)}/message/${key}`)

export const logOrderMessage = async (orderNo: string, key: MessageTemplateKey) =>
  (await request<{ log: MessageLog }>('POST', `${orderPath(orderNo)}/message/${key}/log`)).log

export const createInvoice = async (orderNo: string) =>
  (await request<{ invoice: NonNullable<Order['invoice']> }>('POST', `${orderPath(orderNo)}/invoice`)).invoice

/** Same-origin URL; the staff cookie authorises the download. */
export const invoicePdfUrl = (orderNo: string) => `/api/admin${orderPath(orderNo)}/invoice.pdf`
/** Address, items and gift note, no prices: goes in the parcel. Same PDF as the store pack screen. */
export const packingSlipUrl = (orderNo: string) => `/api/admin/fulfilment/${encodeURIComponent(orderNo)}/packing-slip.pdf`

export const statusLabels: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'Awaiting payment',
  PAID: 'To pack',
  PACKED: 'Packed',
  SHIPPED: 'Shipped',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
}

export const templateLabels: Record<MessageTemplateKey, string> = {
  ORDER_CONFIRMED: 'Order confirmed',
  PACKED: 'Packed',
  SHIPPED: 'Shipped',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  POS_RECEIPT: 'Store receipt',
}
