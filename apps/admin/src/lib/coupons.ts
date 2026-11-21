import type { BadgeTone } from '@boon/ui'
import { request } from './api.ts'
import { isoToIstInput, istInputToIso } from './cms.ts'
import { formatPaise, parseRupees } from './format.ts'
import type { OrderStatus } from './orders.ts'

export type CouponType = 'PERCENT' | 'FLAT' | 'FREE_SHIPPING'
export type MinRequirement = 'NONE' | 'SUBTOTAL' | 'QUANTITY'
export type CouponStatus = 'active' | 'scheduled' | 'expired' | 'disabled'

/** Money fields are paise; a PERCENT value is a whole percent. */
export type CouponInput = {
  code: string
  type: CouponType
  value: number
  minRequirement: MinRequirement
  minSubtotal: number
  minQuantity: number
  maxDiscount: number | null
  firstOrderOnly: boolean
  usageLimit: number | null
  perCustomerLimit: number | null
  startsAt: string | null
  endsAt: string | null
  active: boolean
  note: string | null
}

export type Coupon = CouponInput & { id: number; usedCount: number; createdAt: string; status: CouponStatus }

export type CouponPage = { coupons: Coupon[]; total: number; page: number; pageSize: number }

export type CouponOrder = {
  orderNo: string
  status: OrderStatus
  createdAt: string
  shipName: string
  discount: number
  deliveryFee: number
  total: number
}

export type CouponDetail = {
  coupon: Coupon
  stats: { timesUsed: number; paidOrders: number; totalDiscount: number; totalSales: number }
  recentOrders: CouponOrder[]
}

export const couponsQueryKey = ['admin', 'coupons'] as const

export function fetchCoupons(filters: { q?: string; status?: CouponStatus; page: number }) {
  const qs = new URLSearchParams({ page: String(filters.page) })
  if (filters.q) qs.set('q', filters.q)
  if (filters.status) qs.set('status', filters.status)
  return request<CouponPage>('GET', `/coupons?${qs}`)
}
export const fetchCoupon = (id: number) => request<CouponDetail>('GET', `/coupons/${id}`)
export const saveCoupon = async (id: number | undefined, input: CouponInput) =>
  (await request<{ coupon: Coupon }>(id ? 'PUT' : 'POST', id ? `/coupons/${id}` : '/coupons', input)).coupon
export const deleteCoupon = (id: number) => request<void>('DELETE', `/coupons/${id}`)

export const statusLabels: Record<CouponStatus, string> = { active: 'Active', scheduled: 'Scheduled', expired: 'Expired', disabled: 'Disabled' }
export const statusTones: Record<CouponStatus, BadgeTone> = { active: 'success', scheduled: 'info', expired: 'neutral', disabled: 'warning' }

/** Shopify-style one-liner, e.g. "10% off orders of ₹999 or more · First order only". */
export function couponSummary(c: Pick<CouponInput, 'type' | 'value' | 'minSubtotal' | 'minQuantity' | 'maxDiscount' | 'firstOrderOnly' | 'perCustomerLimit'>) {
  const what = c.type === 'PERCENT' ? `${c.value}% off` : c.type === 'FLAT' ? `${formatPaise(c.value)} off` : 'Free delivery'
  const on = c.minQuantity > 0 ? `on ${c.minQuantity} or more items` : c.minSubtotal > 0 ? `on orders of ${formatPaise(c.minSubtotal)} or more` : 'on every order'
  const parts = [`${what} ${on}`]
  if (c.type === 'PERCENT' && c.maxDiscount !== null) parts.push(`up to ${formatPaise(c.maxDiscount)}`)
  if (c.firstOrderOnly) parts.push('First order only')
  if (c.perCustomerLimit !== null) parts.push(c.perCustomerLimit === 1 ? 'One per customer' : `${c.perCustomerLimit} per customer`)
  return parts.join(' · ')
}

/** No 0/O or 1/I, so a code read out over the phone is not mistyped. 32 letters, so a byte maps without bias. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function generateCode(length = 10) {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')
}

/** The edit form: amounts as typed (rupees), dates as IST datetime-local values. */
export type CouponForm = {
  code: string
  type: CouponType
  value: string
  minRequirement: MinRequirement
  minSubtotal: string
  minQuantity: string
  maxDiscount: string
  firstOrderOnly: boolean
  limitTotal: boolean
  usageLimit: string
  limitPerCustomer: boolean
  perCustomerLimit: string
  startsAt: string
  endsAt: string
  active: boolean
  note: string
}

export const emptyCouponForm = (now = new Date()): CouponForm => ({
  code: '',
  type: 'PERCENT',
  value: '',
  minRequirement: 'NONE',
  minSubtotal: '',
  minQuantity: '',
  maxDiscount: '',
  firstOrderOnly: false,
  limitTotal: false,
  usageLimit: '',
  limitPerCustomer: false,
  perCustomerLimit: '1',
  startsAt: isoToIstInput(now.toISOString()),
  endsAt: '',
  active: true,
  note: '',
})

const rupeesText = (paise: number) => (paise / 100).toFixed(2).replace(/\.00$/, '')

export function couponToForm(c: Coupon): CouponForm {
  return {
    code: c.code,
    type: c.type,
    value: c.type === 'PERCENT' ? String(c.value) : c.type === 'FLAT' ? rupeesText(c.value) : '',
    minRequirement: c.minRequirement,
    minSubtotal: c.minSubtotal > 0 ? rupeesText(c.minSubtotal) : '',
    minQuantity: c.minQuantity > 0 ? String(c.minQuantity) : '',
    maxDiscount: c.maxDiscount !== null ? rupeesText(c.maxDiscount) : '',
    firstOrderOnly: c.firstOrderOnly,
    limitTotal: c.usageLimit !== null,
    usageLimit: c.usageLimit !== null ? String(c.usageLimit) : '',
    limitPerCustomer: c.perCustomerLimit !== null,
    perCustomerLimit: String(c.perCustomerLimit ?? 1),
    startsAt: isoToIstInput(c.startsAt),
    endsAt: isoToIstInput(c.endsAt),
    active: c.active,
    note: c.note ?? '',
  }
}

const wholeNumber = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : null)

/** Form to API body, or the first problem to show. The API checks the same rules again. */
export function formToInput(f: CouponForm): { input: CouponInput } | { error: string } {
  const code = f.code.trim().toUpperCase()
  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) return { error: 'The code needs 3 to 40 letters, numbers, - or _ (no spaces).' }
  let value = 0
  if (f.type === 'PERCENT') {
    const pct = wholeNumber(f.value)
    if (pct === null || pct < 1 || pct > 100) return { error: 'Enter a whole percentage from 1 to 100.' }
    value = pct
  } else if (f.type === 'FLAT') {
    const paise = parseRupees(f.value)
    if (paise === null || paise < 100) return { error: 'Enter a fixed amount of at least ₹1.' }
    value = paise
  }
  let maxDiscount: number | null = null
  if (f.type === 'PERCENT' && f.maxDiscount.trim()) {
    maxDiscount = parseRupees(f.maxDiscount)
    if (maxDiscount === null || maxDiscount < 100) return { error: 'Enter a maximum discount of at least ₹1, or leave it empty.' }
  }
  let minSubtotal = 0
  let minQuantity = 0
  if (f.minRequirement === 'SUBTOTAL') {
    const paise = parseRupees(f.minSubtotal)
    if (paise === null || paise < 100) return { error: 'Enter a minimum purchase amount of at least ₹1.' }
    minSubtotal = paise
  } else if (f.minRequirement === 'QUANTITY') {
    const n = wholeNumber(f.minQuantity)
    if (n === null || n < 1 || n > 1000) return { error: 'Enter a minimum quantity from 1 to 1000 items.' }
    minQuantity = n
  }
  const usageLimit = f.limitTotal ? wholeNumber(f.usageLimit) : null
  if (f.limitTotal && (usageLimit === null || usageLimit < 1)) return { error: 'Enter how many times the code can be used in total.' }
  const perCustomerLimit = f.limitPerCustomer ? wholeNumber(f.perCustomerLimit) : null
  if (f.limitPerCustomer && (perCustomerLimit === null || perCustomerLimit < 1)) return { error: 'Enter how many times each customer can use the code.' }
  if (!f.startsAt) return { error: 'Choose a start date.' }
  if (f.endsAt && f.endsAt <= f.startsAt) return { error: 'The end date must be after the start date.' }
  return {
    input: {
      code,
      type: f.type,
      value,
      minRequirement: f.minRequirement,
      minSubtotal,
      minQuantity,
      maxDiscount,
      firstOrderOnly: f.firstOrderOnly,
      usageLimit,
      perCustomerLimit,
      startsAt: istInputToIso(f.startsAt),
      endsAt: istInputToIso(f.endsAt),
      active: f.active,
      note: f.note.trim() || null,
    },
  }
}
