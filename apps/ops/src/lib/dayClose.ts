import { request } from './api.ts'

/** The fields of GET /api/admin/pos/day this view shows (apps/api/src/modules/pos/service.ts dayReport). */
export type DayCloseTotals = {
  day: string
  billCount: number
  netSales: number
  netAfterReturns: number
  discounts: number
  cashSales: number
  cardSales: number
  upiSales: number
  returnCount: number
  refunds: number
  openingFloat: number
  expectedCash: number
  expensesTotal: number
  withdrawalsTotal: number
  payInsTotal: number
}

export type DayCloseReport = {
  shop: { id: number; name: string }
  report: DayCloseTotals
  opened: { openingFloat: number; openedByName: string; openedAt: string } | null
  closed:
    | (DayCloseTotals & {
        finalizedAt: string | null
        noTally: boolean
        countedCash: number | null
        variance: number | null
        note: string | null
        lastSavedByName: string | null
        lastSavedAt: string | null
      })
    | null
  tallySaves: { id: number; expectedCash: number; countedCash: number | null; variance: number | null; note: string | null; savedByName: string; savedAt: string }[]
}

export const fetchDayClose = (locationId: number, day: string) =>
  request<DayCloseReport>('GET', `/pos/day?${new URLSearchParams({ locationId: String(locationId), day })}`)
