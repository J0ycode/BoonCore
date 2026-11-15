import type { DeleteValues } from '@boon/ui'
import { request } from './api.ts'
import type { OrderStatus } from './orders.ts'

export type OrderDeletePreview = {
  orderNo: string
  status: OrderStatus
  pos: boolean
  itemCount: number
  canRestock: boolean
  restockDefault: boolean
  highImpact: boolean
  unrefundedOnline: number
  dayClosed: boolean
  blocked: string | null
  warnings: string[]
}

export type OrderDeleteResult = { orderNo: string; restocked: boolean; unrefundedOnline: number; dayClosed: boolean; warnings: string[] }

export type BulkResult = {
  results: ({ key: string; ok: true } | { key: string; ok: false; status: number; error: string })[]
  deleted: number
  failed: number
}

export type ProductDeletePreview = {
  id: number
  isActive: boolean
  history: { orderItems: number; movements: number; transferItems: number }
  blocked: string | null
  canArchive: boolean
}

const body = (v: DeleteValues, withRestock: boolean) => ({
  reason: v.reason,
  password: v.password,
  ...(v.confirm && { confirm: v.confirm }),
  ...(withRestock && { restock: v.restock }),
})

const orderPath = (orderNo: string) => `/orders/${encodeURIComponent(orderNo)}`

export const fetchOrderDeletePreview = (orderNo: string) => request<OrderDeletePreview>('GET', `${orderPath(orderNo)}/delete-preview`)

export const deleteOrder = (orderNo: string, v: DeleteValues, canRestock: boolean) =>
  request<OrderDeleteResult>('DELETE', orderPath(orderNo), body(v, canRestock))

export const bulkDeleteOrders = (orderNos: string[], v: DeleteValues) =>
  request<BulkResult>('POST', '/orders/bulk-delete', { ...body(v, true), orderNos })

export const fetchProductDeletePreview = (id: number) => request<ProductDeletePreview>('GET', `/products/${id}/delete-preview`)

export const deleteProduct = (id: number, v: DeleteValues) => request<void>('DELETE', `/products/${id}`, body(v, false))

export const archiveProduct = (id: number, v: DeleteValues) => request<void>('POST', `/products/${id}/archive`, body(v, false))
