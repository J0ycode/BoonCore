import type { DeleteValues } from '@boon/ui'
import { request } from './api.ts'

export const WALK_IN_PHONE = '+910000000000'

export type CustomerDeleteMode = 'anonymise' | 'cascade'

export type CustomerDeletePreview = {
  id: number
  orderCount: number
  paidOrders: number
  highImpact: boolean
  modes: CustomerDeleteMode[]
}

export type CustomerDeleteResult = { id: number; mode: 'deleted' | 'anonymised' | 'cascade'; orders: { orderNo: string; unrefundedOnline: number }[] }

export type BulkResult = {
  results: ({ key: string; ok: true } | { key: string; ok: false; status: number; error: string })[]
  deleted: number
  failed: number
}

const body = (v: DeleteValues) => ({ reason: v.reason, password: v.password, restock: v.restock, ...(v.confirm && { confirm: v.confirm }) })
const asMode = (choice: string): CustomerDeleteMode | undefined => (choice === 'anonymise' || choice === 'cascade' ? choice : undefined)

export const fetchCustomerDeletePreview = (id: number) => request<CustomerDeletePreview>('GET', `/ops/customers/${id}/delete-preview`)

export function deleteCustomer(id: number, v: DeleteValues) {
  const mode = asMode(v.choice)
  return request<CustomerDeleteResult>('DELETE', `/ops/customers/${id}${mode ? `?mode=${mode}` : ''}`, body(v))
}

export const bulkDeleteCustomers = (ids: number[], v: DeleteValues) =>
  request<BulkResult>('POST', '/ops/customers/bulk-delete', { ...body(v), ids, mode: asMode(v.choice) })

export const deleteCustomerNote = (customerId: number, noteId: number, v: DeleteValues) =>
  request<void>('DELETE', `/ops/customers/${customerId}/notes/${noteId}`, body(v))
