import { request } from './api.ts'
import type { OrderStatus } from './orders.ts'

/** A website customer with ONLINE order totals only; shop (POS) bills are never sent to the website admin. */
export type WebsiteCustomer = {
  id: number
  name: string
  /** Null for accounts made by Google or an email code until a phone is added. */
  phone: string | null
  email: string | null
  createdAt: string
  orderCount: number
  totalSpent: number
  lastOrderAt: string | null
}

export type CustomerPage = { customers: WebsiteCustomer[]; total: number; page: number; pageSize: number }

export type CustomerOrder = { id: number; orderNo: string; status: OrderStatus; total: number; createdAt: string; itemCount: number }

export const customersQueryKey = ['admin', 'customers'] as const

export function fetchCustomers(filters: { q?: string; page: number }) {
  const qs = new URLSearchParams({ page: String(filters.page) })
  if (filters.q) qs.set('q', filters.q)
  return request<CustomerPage>('GET', `/customers?${qs}`)
}

/** Boon Credits: one balance across shop and website. Shop bill numbers come back null to the website admin. */
export type CreditLedger = {
  balance: number
  nextExpiry: { credits: number; at: string } | null
  lots: {
    id: number
    orderNo: string | null
    channel: 'ONLINE' | 'POS'
    earned: number
    reversed: number
    remaining: number
    earnedAt: string
    expiresAt: string
    expired: boolean
  }[]
  entries: {
    id: number
    type: 'EARN' | 'REDEEM' | 'EXPIRE' | 'REVERSE'
    credits: number
    createdAt: string
    lotId: number | null
    orderNo: string | null
    channel: 'ONLINE' | 'POS' | null
  }[]
}

export const fetchCustomer = (id: number) =>
  request<{ customer: WebsiteCustomer; orders: CustomerOrder[]; credits?: CreditLedger }>('GET', `/customers/${id}`)
