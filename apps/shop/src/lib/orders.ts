import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ApiError, request, type Customer } from './api.ts'
import type { ImageVariant } from './images.ts'

export type OrderStatus = 'PENDING_PAYMENT' | 'PAID' | 'PACKED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | 'EXPIRED'

export const statusLabels: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'Awaiting payment',
  PAID: 'Order confirmed',
  PACKED: 'Packed',
  SHIPPED: 'Shipped',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Payment not completed',
}

export type TimelineEntry = { status: OrderStatus; at: string }
export type Shipment = { courier: string; trackingNo: string | null; trackingUrl: string | null; shippedAt: string }
/** Refunds are paid by hand; the customer sees "being processed" until the owner marks them done. */
export type RefundState = { status: 'PROCESSING' | 'REFUNDED'; amount: number; refundedAt: string | null }

/** PERCENT value is whole percent, FLAT value is paise; FREE_SHIPPING takes nothing off the items and waives delivery. */
export type Coupon = { code: string; type: 'PERCENT' | 'FLAT' | 'FREE_SHIPPING'; value: number }

export type QuoteItem = {
  variantId: number
  productId: number
  productName: string
  slug: string
  variantLabel: string
  sku: string
  price: number
  mrp: number
  qty: number
  lineTotal: number
}

export type Quote = {
  items: QuoteItem[]
  subtotal: number
  discount: number
  deliveryFee: number
  giftWrap: boolean
  /** Added to total only when gift wrap is chosen. */
  giftWrapFee: number
  /** What gift wrap costs if chosen (0 = free). */
  giftWrapPrice: number
  /** Delivery estimate in days from today, set in admin settings. */
  deliveryDays: { min: number; max: number }
  total: number
  coupon: Coupon | null
  /** Boon Credits balance and how many this order could use (0 below Rs 2000). Missing from older servers. */
  credits?: { balance: number; usable: number }
}

export type CheckoutBody = { addressId: number; couponCode?: string; giftWrap?: boolean; giftNote?: string; useCredits?: boolean }

/** 1 Boon Credit = Rs 5 off; usable on orders of Rs 2000 or more. */
export const CREDIT_VALUE = 500
export const CREDIT_MIN_BILL = 200_000
export type CreditSummary = { balance: number; nextExpiry: { credits: number; at: string } | null }
export type CheckoutStarted = { orderNo: string; paymentSessionId: string; cashfreeEnv: 'sandbox' | 'production' }
/** 409 body from quote/checkout when some lines no longer have enough stock. */
export type StockProblem = { variantId: number; available: number }

export type OrderSummary = {
  orderNo: string
  status: OrderStatus
  total: number
  createdAt: string
  /** null with detailsHidden: a phone + name sign-in sees only number, date, status and total of earlier orders. */
  itemCount: number | null
  firstItemName: string | null
  detailsHidden?: boolean
}

export type OrderDetail = {
  orderNo: string
  status: OrderStatus
  subtotal: number
  discount: number
  deliveryFee: number
  total: number
  couponCode: string | null
  giftWrap: boolean
  giftWrapFee: number
  giftNote: string | null
  /** Boon Credits used (and the paise they took off) and earned by this order. Missing from older servers. */
  creditsRedeemed?: number
  creditDiscount?: number
  creditsEarned?: number
  paidAt: string | null
  createdAt: string
  /** Pending payment and the stock hold has not run out: "Pay now" can reopen Cashfree. */
  canPay: boolean
  shipment: Shipment | null
  refund: RefundState | null
  shippingAddress: {
    name: string
    phone: string
    line1: string
    line2: string | null
    landmark: string | null
    city: string
    state: string
    pincode: string
  }
  items: {
    variantId: number
    productName: string
    variantLabel: string
    sku: string
    price: number
    mrp: number
    qty: number
    lineTotal: number
    slug: string
    image: string | null
    imageVariants?: ImageVariant[] | null
  }[]
  timeline: TimelineEntry[]
}

export type Tracking = {
  orderNo: string
  status: OrderStatus
  placedAt: string
  firstName: string
  timeline: TimelineEntry[]
  shipment: Shipment | null
  refund: RefundState | null
}

export const fetchQuote = (body: CheckoutBody) => request<Quote>('POST', '/checkout/quote', body)
export const startCheckout = (body: CheckoutBody) => request<CheckoutStarted>('POST', '/checkout', body)
/** Reopens the still-active payment session of a pending order. 409 once the order can no longer be paid. */
export const retryPayment = (orderNo: string) =>
  request<CheckoutStarted>('POST', `/orders/${encodeURIComponent(orderNo)}/retry-payment`)
export const trackOrder = (orderNo: string, phone: string) => request<Tracking>('POST', '/track', { orderNo, phone })
export const updateMe = (input: { name?: string; email?: string | null }) =>
  request<{ customer: Customer }>('PATCH', '/auth/me', input)

export const stockProblems = (err: unknown): StockProblem[] =>
  err instanceof ApiError && err.status === 409 && Array.isArray(err.data.problems) ? (err.data.problems as StockProblem[]) : []

export const useOrders = (page: number) =>
  useQuery({
    queryKey: ['orders', page],
    queryFn: () =>
      request<{ items: OrderSummary[]; total: number; page: number; pageCount: number }>('GET', `/orders?page=${page}`),
    placeholderData: keepPreviousData,
  })

export const useCredits = (enabled = true) =>
  useQuery({ queryKey: ['credits'], queryFn: () => request<CreditSummary>('GET', '/credits'), enabled })

export const useOrder = (orderNo: string) =>
  useQuery({
    queryKey: ['order', orderNo],
    queryFn: async () => (await request<{ order: OrderDetail }>('GET', `/orders/${encodeURIComponent(orderNo)}`)).order,
    retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 1,
  })

export const POLL_INTERVAL_MS = 3000
export const POLL_TIMEOUT_MS = 60_000

export type PaymentOutcome = 'paid' | 'failed' | 'polling' | 'pending'

/** Maps the latest payment-status poll to what the return page shows; `pending` means we gave up waiting. */
export function paymentOutcome(status: OrderStatus | undefined, elapsedMs: number): PaymentOutcome {
  if (status === 'CANCELLED' || status === 'EXPIRED') return 'failed'
  if (status && status !== 'PENDING_PAYMENT') return 'paid'
  return elapsedMs >= POLL_TIMEOUT_MS ? 'pending' : 'polling'
}

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
