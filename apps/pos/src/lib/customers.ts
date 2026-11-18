import { request } from './api.ts'

/**
 * A shop customer with POS bill totals only; website orders are never sent to the POS. Shop staff get only customers
 * billed at their shops in the last 7 days, with only those bills (the API enforces it).
 */
export type ShopCustomer = {
  id: number
  name: string
  phone: string | null
  email: string | null
  createdAt: string
  orderCount: number
  totalSpent: number
  lastOrderAt: string | null
}

export type ShopBill = { id: number; orderNo: string; total: number; createdAt: string; shop: string | null; itemCount: number }

export function fetchShopCustomers(filters: { q?: string; page: number }) {
  const qs = new URLSearchParams({ page: String(filters.page) })
  if (filters.q) qs.set('q', filters.q)
  return request<{ customers: ShopCustomer[]; total: number; page: number; pageSize: number }>('GET', `/pos/customers/list?${qs}`)
}

export const fetchShopCustomer = (id: number) => request<{ customer: ShopCustomer; orders: ShopBill[] }>('GET', `/pos/customers/${id}`)
