import { request } from './api.ts'

export type RefundMethod = 'CASHFREE' | 'UPI' | 'BANK' | 'CASH'
export type RefundStatus = 'TODO' | 'DONE'

export type RefundTask = {
  id: number
  amount: number
  reason: string
  source: 'ORDER_CANCELLED' | 'LATE_PAYMENT' | 'RETURN'
  status: RefundStatus
  method: RefundMethod | null
  reference: string | null
  note: string | null
  doneAt: string | null
  createdAt: string
  orderNo: string
  customerName: string
  customerPhone: string
  orderTotal: number
  cashfreePaymentIds: string[]
  createdByName: string | null
  doneByName: string | null
}

export type RefundPage = { items: RefundTask[]; total: number; page: number; pageSize: number }

export const refundMethodLabels: Record<RefundMethod, string> = {
  CASHFREE: 'Cashfree dashboard',
  UPI: 'UPI',
  BANK: 'Bank transfer',
  CASH: 'Cash',
}

export const refundSourceLabels: Record<RefundTask['source'], string> = {
  ORDER_CANCELLED: 'Order cancelled',
  LATE_PAYMENT: 'Paid after expiry',
  RETURN: 'Return accepted',
}

export const refundsQueryKey = ['admin', 'refunds'] as const

export const fetchRefunds = (status: RefundStatus, page: number) =>
  request<RefundPage>('GET', `/refunds?status=${status}&page=${page}&pageSize=25`)

export const markRefundDone = (id: number, input: { method: RefundMethod; reference?: string; note?: string }) =>
  request<{ task: RefundTask }>('POST', `/refunds/${id}/done`, input)

/** For an accepted return on an online order; the API caps it at what is still refundable. */
export const addRefund = (input: { orderNo: string; amount: number; reason: string }) => request<{ task: { id: number } }>('POST', '/refunds', input)

export type BackInStockProduct = {
  productId: number
  name: string
  slug: string
  waiting: number
  pending: number
  sent: number
  sizes: { variantId: number; label: string; inStock: boolean; open: number }[]
}

export type BackInStockRequest = {
  id: number
  email: string | null
  phone: string | null
  status: 'WAITING' | 'PENDING' | 'SENT'
  createdAt: string
  triggeredAt: string | null
  sentAt: string | null
  size: string
}

export const backInStockQueryKey = ['admin', 'back-in-stock'] as const
export const fetchBackInStock = () => request<{ items: BackInStockProduct[]; smtpConfigured: boolean }>('GET', '/back-in-stock')
export const fetchBackInStockProduct = (productId: number) => request<{ items: BackInStockRequest[] }>('GET', `/back-in-stock/${productId}`)
