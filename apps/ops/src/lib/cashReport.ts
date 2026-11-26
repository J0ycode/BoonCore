import { request } from './api.ts'

export type CashType = 'EXPENSE' | 'WITHDRAWAL' | 'PAY_IN'
export const CASH_TYPES: { value: CashType; label: string }[] = [
  { value: 'EXPENSE', label: 'Expense' },
  { value: 'WITHDRAWAL', label: 'Withdrawal' },
  { value: 'PAY_IN', label: 'Cash in' },
]
export const cashTypeLabel = (t: string) => CASH_TYPES.find((x) => x.value === t)?.label ?? t

/** Same lists the API validates (apps/api/src/modules/pos/cash.ts). */
export const CASH_CATEGORIES: Record<CashType, { value: string; label: string }[]> = {
  EXPENSE: [
    { value: 'TEA_SNACKS', label: 'Tea & snacks' },
    { value: 'CLEANING', label: 'Cleaning' },
    { value: 'TRANSPORT', label: 'Transport' },
    { value: 'SUPPLIES', label: 'Supplies' },
    { value: 'REPAIRS', label: 'Repairs' },
    { value: 'SALARY_ADVANCE', label: 'Salary advance' },
    { value: 'CHITTY', label: 'Chitty' },
    { value: 'OTHER', label: 'Other' },
  ],
  WITHDRAWAL: [
    { value: 'OWNER_WITHDRAWAL', label: 'Owner withdrawal' },
    { value: 'BANK_DEPOSIT', label: 'Bank deposit' },
    { value: 'OTHER', label: 'Other' },
  ],
  PAY_IN: [
    { value: 'CHANGE_TOP_UP', label: 'Change top-up' },
    { value: 'OTHER', label: 'Other' },
  ],
}

export type CashFilters = { from: string; to: string; locationId?: number; type?: CashType; category?: string }
type Sums = { expenses: number; withdrawals: number; payIns: number }

export type CashReport = {
  totals: Sums & { count: number; voidedCount: number }
  byCategory: { type: CashType; category: string; label: string; amount: number; count: number }[]
  byShop: (Sums & { locationId: number; name: string })[]
  daily: (Sums & {
    day: string
    locationId: number
    shop: string
    /** Finalized after midnight. */
    closed: boolean
    /** Today, with a tally saved so far. */
    tallySaved: boolean
    /** Closed without any tally saved. */
    noTally: boolean
    openingFloat: number
    floatSource: 'CARRIED' | 'MANUAL' | null
    cashSales: number | null
    cashRefunds: number | null
    expectedCash: number | null
    countedCash: number | null
    variance: number | null
  })[]
  entries: {
    id: number
    day: string
    shop: string
    type: CashType
    categoryLabel: string
    amount: number
    note: string | null
    createdByName: string
    approverName: string | null
    createdAt: string
    voidedAt: string | null
    voidedByName: string | null
    voidReason: string | null
    editedAt: string | null
    editedByName: string | null
  }[]
  truncated: boolean
  shops: { id: number; name: string }[]
}

const query = (f: CashFilters) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== '') q.set(k, String(v))
  return q.toString()
}

export const fetchCashReport = (f: CashFilters) => request<CashReport>('GET', `/ops/reports/cash?${query(f)}`)
/** Entry list CSV (cookie-authenticated GET). */
export const cashCsvUrl = (f: CashFilters) => `/api/admin/ops/reports/cash/export.csv?${query(f)}`
