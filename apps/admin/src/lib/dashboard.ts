import { request } from './api.ts'

export type DashboardSummary = {
  toPack: number
  toShip: number
  todayPaidCount: number
  todayPaidRevenue: number
  lowStock: number
  pendingOtp: number
}

export const dashboardQueryKey = ['admin', 'dashboard'] as const

export const fetchDashboardSummary = async () =>
  (await request<{ summary: DashboardSummary }>('GET', '/dashboard/summary')).summary
