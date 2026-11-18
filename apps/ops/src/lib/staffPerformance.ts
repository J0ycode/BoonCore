import { request, type StaffRole } from './api.ts'

export type StaffPerformanceFilters = { from: string; to: string; locationId?: number }

export type StaffPerformanceRow = {
  staffId: number
  name: string
  /** Null when the account has since been removed (the name on the bill is kept). */
  role: StaffRole | null
  billedBills: number
  billedValue: number
  assistedBills: number
  assistedValue: number
  bills: number
  value: number
  avgBill: number
  returns: number
  topShop: string | null
}

export type StaffPerformance = {
  staff: StaffPerformanceRow[]
  totals: { bills: number; value: number; assistedBills: number; returns: number }
  series: { day: string; bills: number; value: number }[]
}

const query = (f: StaffPerformanceFilters) => {
  const q = new URLSearchParams({ from: f.from, to: f.to })
  if (f.locationId) q.set('locationId', String(f.locationId))
  return q.toString()
}

export const fetchStaffPerformance = (f: StaffPerformanceFilters) =>
  request<StaffPerformance>('GET', `/ops/reports/staff-performance?${query(f)}`)
/** Ranked table CSV (cookie-authenticated GET). */
export const staffPerformanceCsvUrl = (f: StaffPerformanceFilters) => `/api/admin/ops/reports/staff-performance/export.csv?${query(f)}`
