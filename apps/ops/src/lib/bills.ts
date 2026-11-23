import type { ReceiptData, ReceiptPaymentMethod } from '@boon/ui'
import { request } from './api.ts'

/** GET /api/admin/ops/bills filters. Dates are IST days (YYYY-MM-DD). */
export type BillFilters = {
  from: string
  to: string
  locationId?: number
  q?: string
  cashierId?: number
  method?: ReceiptPaymentMethod
  returns?: 'yes'
  page?: number
}

export type BillRow = {
  orderNo: string
  createdAt: string
  shop: { id: number; name: string; billPrefix: string | null } | null
  customer: { name: string; phone: string } | null
  itemCount: number
  total: number
  methods: ReceiptPaymentMethod[]
  cashierName: string | null
  assistedByName: string | null
  returnCount: number
  refunded: number
  /** Paid for in part by a return on an earlier bill. */
  exchange: boolean
}

export type BillList = {
  items: BillRow[]
  page: number
  pageSize: number
  /** For every bill the filters cover, not only this page. Money in paise. */
  totals: { bills: number; sales: number; returns: number; netSales: number; discounts: number; credits: number }
  shops: { id: number; name: string; billPrefix: string | null }[]
  cashiers: { id: number; name: string }[]
}

export const BILL_PAGE_SIZE = 25
const METHODS: readonly string[] = ['CASH', 'CARD', 'UPI']

/** Today as an IST calendar day. */
export const istToday = (now = Date.now()) => new Date(now + 330 * 60_000).toISOString().slice(0, 10)

/** Filters from the page URL (?from&to&shop&q&cashier&method&returns&page); the range defaults to today in IST. */
export function billFiltersFrom(params: URLSearchParams, today = istToday()): BillFilters {
  const method = params.get('method') ?? ''
  return {
    from: params.get('from') || today,
    to: params.get('to') || today,
    locationId: Number(params.get('shop')) || undefined,
    q: params.get('q')?.trim() || undefined,
    cashierId: Number(params.get('cashier')) || undefined,
    method: METHODS.includes(method) ? (method as ReceiptPaymentMethod) : undefined,
    returns: params.get('returns') === 'yes' ? 'yes' : undefined,
    page: Number(params.get('page')) || 1,
  }
}

/** The API query string; unset filters are left out. */
export function billsQueryString(f: BillFilters) {
  const q = new URLSearchParams({ from: f.from, to: f.to, pageSize: String(BILL_PAGE_SIZE) })
  if (f.locationId) q.set('locationId', String(f.locationId))
  if (f.q) q.set('q', f.q)
  if (f.cashierId) q.set('cashierId', String(f.cashierId))
  if (f.method) q.set('method', f.method)
  if (f.returns) q.set('returns', f.returns)
  if (f.page && f.page > 1) q.set('page', String(f.page))
  return q.toString()
}

export const fetchBills = (f: BillFilters) => request<BillList>('GET', `/ops/bills?${billsQueryString(f)}`)

export const fetchBill = (orderNo: string) => request<ReceiptData>('GET', `/ops/bills/${encodeURIComponent(orderNo)}`)

/** The badge text for a bill's returns, or null when it has none. */
export function returnsBadge(b: Pick<BillRow, 'returnCount' | 'exchange'>): string | null {
  const parts = [b.returnCount === 1 ? 'Return' : b.returnCount > 1 ? `${b.returnCount} returns` : null, b.exchange ? 'Exchange' : null]
  const text = parts.filter(Boolean).join(' · ')
  return text || null
}

export type PublicSettings = { whatsappNumber: string | null }

/** The shop's WhatsApp number for the receipt footer. Served at /api/settings/public (outside /api/admin). */
async function fetchPublicSettings(): Promise<PublicSettings> {
  const res = await fetch('/api/settings/public', { credentials: 'same-origin' })
  if (!res.ok) throw new Error('Could not load the shop settings.')
  const data = (await res.json()) as Partial<PublicSettings>
  return { whatsappNumber: data.whatsappNumber ?? null }
}

export const publicSettingsQuery = { queryKey: ['settings', 'public'], queryFn: fetchPublicSettings, staleTime: 5 * 60_000 }
