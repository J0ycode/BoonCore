/** Shapes and month maths for the staff attendance view (POS and store app). Mirrors apps/api/src/modules/attendance. */
export type AttendanceStatus = 'PENDING' | 'APPROVED' | 'REJECTED'

export type AttendanceLocation = { id: number; name: string; code: string }

export type AttendanceRecord = {
  id: number
  date: string
  status: AttendanceStatus
  checkInAt: string
  checkOutAt: string | null
  hours: number
  note: string | null
  reviewNote: string | null
  reviewedAt: string | null
  reviewerName: string | null
  location: AttendanceLocation
}

/** GET /api/admin/attendance/me */
export type MyAttendance = {
  month: string
  today: string
  joinedOn: string
  records: AttendanceRecord[]
  locations: AttendanceLocation[]
}

/** ABSENT: a past day without a record. UPCOMING: today or later without a record. NONE: before the account existed. */
export type DayStatus = AttendanceStatus | 'ABSENT' | 'UPCOMING' | 'NONE'

export type AttendanceDay = { date: string; status: DayStatus; record: AttendanceRecord | null }

export type AttendanceTotals = { present: number; pending: number; rejected: number; absent: number; hours: number }

/** Every YYYY-MM-DD of a YYYY-MM month. */
export function monthDays(month: string): string[] {
  const [y, m] = month.split('-').map(Number)
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
}

/** The YYYY-MM `delta` months away. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export const monthLabel = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export function dayStatus(date: string, record: AttendanceRecord | null, today: string, joinedOn: string): DayStatus {
  if (record) return record.status
  if (date < joinedOn) return 'NONE'
  return date < today ? 'ABSENT' : 'UPCOMING'
}

export function monthRows(month: string, records: AttendanceRecord[], today: string, joinedOn: string): AttendanceDay[] {
  const byDay = new Map(records.map((r) => [r.date, r]))
  return monthDays(month).map((date) => {
    const record = byDay.get(date) ?? null
    return { date, status: dayStatus(date, record, today, joinedOn), record }
  })
}

/** present = approved days; hours = approved days only (the same rule as the owner's report). */
export function monthTotals(days: AttendanceDay[]): AttendanceTotals {
  const totals: AttendanceTotals = { present: 0, pending: 0, rejected: 0, absent: 0, hours: 0 }
  for (const d of days) {
    if (d.status === 'APPROVED') {
      totals.present += 1
      totals.hours += d.record?.hours ?? 0
    } else if (d.status === 'PENDING') totals.pending += 1
    else if (d.status === 'REJECTED') totals.rejected += 1
    else if (d.status === 'ABSENT') totals.absent += 1
  }
  totals.hours = Math.round(totals.hours * 100) / 100
  return totals
}

/** 8.5 -> "8h 30m". */
export function formatHours(hours: number): string {
  const minutes = Math.round(hours * 60)
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

/** Clock time in IST, e.g. "09:05". */
export const istTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' })

/** "Mon 3" for a YYYY-MM-DD. */
export const dayLabel = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })

export const statusText: Record<DayStatus, string> = {
  APPROVED: 'Approved',
  PENDING: 'Pending',
  REJECTED: 'Rejected',
  ABSENT: 'Absent',
  UPCOMING: '',
  NONE: '',
}
