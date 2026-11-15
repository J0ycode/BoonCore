import type { AttendanceRecord, AttendanceStatus, AttendanceTotals } from '@boon/ui'
import { request, type StaffRole } from './api.ts'

export type PendingRecord = AttendanceRecord & { user: { id: number; name: string; username: string; role: StaffRole } }

export type ReportStaff = {
  id: number
  name: string
  username: string
  role: StaffRole
  active: boolean
  joinedOn: string
  cells: Record<string, AttendanceStatus>
  /** Days marked from a kiosk: date to who marked it. */
  kiosk: Record<string, string | null>
  summary: AttendanceTotals
}

export type AttendanceReport = { month: string; today: string; days: string[]; staff: ReportStaff[] }

export type StaffMonth = {
  user: { id: number; name: string; username: string; role: StaffRole; active: boolean }
  month: string
  today: string
  joinedOn: string
  records: AttendanceRecord[]
  summary: AttendanceTotals
}

export type PendingFilters = { locationId?: number; from?: string; to?: string }
export type ReportFilters = { month?: string; locationId?: number; role?: 'STAFF' | 'STORE_STAFF' }

const query = (params: Record<string, string | number | undefined>) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v))
  return q.toString()
}

export const attendanceQueryKey = ['ops', 'attendance'] as const

export const fetchPending = async (f: PendingFilters) =>
  (await request<{ items: PendingRecord[] }>('GET', `/attendance/pending?${query(f)}`)).items
export const reviewAttendance = (ids: number[], status: 'APPROVED' | 'REJECTED', reviewNote: string) =>
  request<{ updated: number }>('POST', '/attendance/review', { ids, status, reviewNote })
export const fetchAttendanceReport = (f: ReportFilters) => request<AttendanceReport>('GET', `/attendance/report?${query(f)}`)
export const fetchStaffMonth = (id: number, month?: string) =>
  request<StaffMonth>('GET', `/attendance/staff/${id}?${query({ month })}`)

/** Grid symbol for a day: approved, pending, rejected, or blank for no record (absent, today, future). */
export const cellSymbol = (status: AttendanceStatus | undefined) =>
  status === 'APPROVED' ? '✓' : status === 'PENDING' ? '?' : status === 'REJECTED' ? '✗' : ''

/** CSV rows for the monthly report: one row per staff member, a column per day, then the totals. */
export function reportCsvRows(report: AttendanceReport): (string | number)[][] {
  const header = ['Staff', 'Username', 'Role', ...report.days.map((d) => d.slice(8)), 'Present', 'Pending', 'Rejected', 'Absent', 'Hours']
  return [
    header,
    ...report.staff.map((s) => [
      s.name,
      s.username,
      s.role,
      ...report.days.map((d) => (s.cells[d] === 'APPROVED' ? 'P' : s.cells[d] === 'PENDING' ? '?' : s.cells[d] === 'REJECTED' ? 'R' : '')),
      s.summary.present,
      s.summary.pending,
      s.summary.rejected,
      s.summary.absent,
      s.summary.hours,
    ]),
  ]
}

/** Totals across every staff row, for the report footer. */
export const reportTotals = (staff: ReportStaff[]): AttendanceTotals =>
  staff.reduce<AttendanceTotals>(
    (t, s) => ({
      present: t.present + s.summary.present,
      pending: t.pending + s.summary.pending,
      rejected: t.rejected + s.summary.rejected,
      absent: t.absent + s.summary.absent,
      hours: Math.round((t.hours + s.summary.hours) * 100) / 100,
    }),
    { present: 0, pending: 0, rejected: 0, absent: 0, hours: 0 },
  )
