import { request, type StaffRole } from './api.ts'
import type { StaffChanges } from './roles.ts'

export const STAFF_ROLES: { value: StaffRole; label: string; hint: string }[] = [
  { value: 'DEVELOPER', label: 'Developer', hint: 'Full access, including Roles, settings & security and the developer dashboard.' },
  { value: 'OWNER', label: 'Owner', hint: 'Every app except Roles, settings & security and the developer dashboard.' },
  { value: 'STORE_STAFF', label: 'Store staff', hint: 'Products, website stock and the store system.' },
  { value: 'STAFF', label: 'Staff', hint: 'The till and a read-only stock view of their shops.' },
  { value: 'TEST', label: 'Test login', hint: 'Picks a role at sign-in and works in a test copy of the data. Nothing it does is saved.' },
]
export const roleLabel = (role: StaffRole) => STAFF_ROLES.find((r) => r.value === role)?.label ?? role

export type LocationRef = { id: number; name: string; code: string }
export type ShopLocation = LocationRef & { type: 'WAREHOUSE' | 'STORE' | 'ONLINE' }

export type Staff = {
  id: number
  name: string
  username: string
  email: string | null
  role: StaffRole
  /** Two-digit code printed on POS bills ("Billed: 0307"); null for an account without one. */
  staffCode: string | null
  active: boolean
  /** Set once the account is deleted: login is closed for good and the name stays on old records. */
  deletedAt: string | null
  createdAt: string
  lastLoginAt: string | null
  /** App the last login came from: shop, admin, store, pos, ops or other. */
  lastLoginApp: string | null
  lastSeenAt: string | null
  /** Whether an attendance kiosk PIN is set. The PIN itself is never returned. */
  hasAttendancePin: boolean
  locations: LocationRef[]
}

export const locationsQueryKey = ['ops', 'locations'] as const
export const staffQueryKey = ['ops', 'staff'] as const

export const fetchLocations = async () =>
  (await request<{ locations: ShopLocation[] }>('GET', '/ops/locations')).locations
export const fetchStaff = async () => (await request<{ staff: Staff[] }>('GET', '/ops/staff')).staff
/** `currentPassword` is your own password, needed for new users and login ID, role, password or deactivation changes. */
export const createStaff = async (input: StaffChanges & { currentPassword: string }) =>
  (await request<{ staff: Staff }>('POST', '/ops/staff', input)).staff
export const updateStaff = async (id: number, input: StaffChanges & { currentPassword?: string }) =>
  (await request<{ staff: Staff }>('PATCH', `/ops/staff/${id}`, input)).staff

/** "removed": the account had no history and is gone. "closed": kept as a deleted account so old records keep the name. */
export const deleteStaff = async (id: number, input: { confirm: string; reason: string; password: string }) =>
  (await request<{ result: 'removed' | 'closed' }>('DELETE', `/ops/staff/${id}`, input)).result

export type Channel = 'ONLINE' | 'POS'
export const channelLabel = (c: Channel) => (c === 'POS' ? 'Shop (POS)' : 'Website')

export type CustomerRow = {
  id: number
  name: string
  /** Null for accounts made by Google or an email code until a phone is added. */
  phone: string | null
  email: string | null
  createdAt: string
  tags: string[]
  orderCount: number
  lifetimeValue: number
  lastOrderAt: string | null
  /** Listed in the website admin (website order or account) and in the POS (shop bill). Can be both. */
  website: boolean
  shop: boolean
}

export type CustomerFilters = {
  q?: string
  hasOrders?: string
  channel?: string
  audience?: string
  lastOrderFrom?: string
  lastOrderTo?: string
  tag?: string
}

export type CustomerNote = { id: number; text: string; createdAt: string; user: { id: number; name: string } | null }

export type CustomerDetail = {
  customer: CustomerRow
  addresses: {
    id: number
    name: string
    phone: string
    line1: string
    line2: string | null
    landmark: string | null
    city: string
    state: string
    pincode: string
    isDefault: boolean
  }[]
  notes: CustomerNote[]
  channelTotals: { channel: Channel; orders: number; revenue: number }[]
  orders: {
    id: number
    orderNo: string
    channel: Channel
    status: string
    subtotal: number
    discount: number
    total: number
    createdAt: string
    itemCount: number
    /** POS bills only: the cashier and the staff member who helped. Online orders have null for both. */
    cashierName: string | null
    assistedByName: string | null
  }[]
}

const query = (params: Record<string, string | number | undefined>) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v))
  return q.toString()
}

/** Download link for the CSV of every customer matching the filters (cookie-authenticated GET). */
export const customersCsvUrl = (filters: CustomerFilters) => `/api/admin/ops/customers/export.csv?${query(filters)}`
export const fetchCustomers = (filters: CustomerFilters & { page: number }) =>
  request<{ customers: CustomerRow[]; total: number; page: number; pageSize: number }>(
    'GET',
    `/ops/customers?${query(filters)}`,
  )
export const fetchCustomerTags = async () =>
  (await request<{ tags: { tag: string; count: number }[] }>('GET', '/ops/customers/tags')).tags
export const fetchCustomer = (id: number) => request<CustomerDetail>('GET', `/ops/customers/${id}`)
export const addCustomerNote = async (id: number, text: string) =>
  (await request<{ note: CustomerNote }>('POST', `/ops/customers/${id}/notes`, { text })).note
export const setCustomerTags = async (id: number, tags: string[]) =>
  (await request<{ tags: string[] }>('PUT', `/ops/customers/${id}/tags`, { tags })).tags

export type Range = { from: string; to: string; groupBy: 'day' | 'month' }

export type SalesReport = {
  series: { period: string; online: number; pos: number; revenue: number; orders: number; discount: number }[]
  byChannel: Record<Channel, { orders: number; revenue: number }>
  totals: { orders: number; revenue: number; discount: number }
  byLocation: { locationId: number | null; name: string; orders: number; revenue: number }[]
}
export type ProductRow = { productId: number | null; name: string; qty: number; revenue: number }
export type TopProducts = { byRevenue: ProductRow[]; byQty: ProductRow[] }
export type CategoryRow = { categoryId: number | null; name: string; qty: number; revenue: number }
export type DiscountsReport = {
  totalDiscount: number
  discountedOrders: number
  byCode: { code: string | null; orders: number; discount: number }[]
}
/** costValue counts only the units whose size has a purchase price (costedUnits of units). */
export type StockValueRow = { locationId: number; name: string; code: string; units: number; value: number; mrpValue: number; costValue: number; costedUnits: number }
export type LowStockRow = {
  location: LocationRef
  variantId: number
  sku: string
  productName: string
  variantLabel: string
  quantity: number
  lowStockThreshold: number
}

export const fetchSales = (r: Range) => request<SalesReport>('GET', `/ops/reports/sales?${query(r)}`)
/** Reports page shows the top 5; leave limit off for the full list (CSV export). */
export const REPORT_TOP_N = 5
export const fetchTopProducts = (r: Range, limit?: number) =>
  request<TopProducts>('GET', `/ops/reports/top-products?${query({ ...r, limit })}`)
export const fetchCategories = async (r: Range, limit?: number) =>
  (await request<{ categories: CategoryRow[] }>('GET', `/ops/reports/categories?${query({ ...r, limit })}`)).categories
export const fetchDiscounts = (r: Range) => request<DiscountsReport>('GET', `/ops/reports/discounts?${query(r)}`)
export const fetchStockValue = async () =>
  (await request<{ locations: StockValueRow[] }>('GET', '/ops/reports/stock-value')).locations
export const fetchLowStock = async (locationId?: number) =>
  (await request<{ items: LowStockRow[] }>('GET', `/ops/reports/low-stock?${query({ locationId })}`)).items
