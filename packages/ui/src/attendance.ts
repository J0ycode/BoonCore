/** Shapes and month maths for the staff attendance view (POS and store app). Mirrors apps/api/src/modules/attendance. */
import type { BadgeTone } from './Badge.tsx'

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
  /** "self": the staff member's own login. "kiosk": a colleague marked it on a shared device. */
  markedVia: 'self' | 'kiosk'
  markedByName: string | null
  markedFromApp: string | null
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

/** "Marked by Asha (kiosk)" or "Self" for a record. */
export const markedByText = (r: Pick<AttendanceRecord, 'markedVia' | 'markedByName'>) =>
  r.markedVia === 'kiosk' ? `Marked by ${r.markedByName ?? 'a former staff member'} (kiosk)` : 'Self'

// ---- Kiosk: a shared device marks attendance for colleagues ----

export type KioskToday = { status: AttendanceStatus; checkInAt: string; checkOutAt: string | null }

export type KioskPerson = {
  id: number
  name: string
  initials: string
  role: 'STAFF' | 'STORE_STAFF'
  hasPin: boolean
  today: KioskToday | null
}

/** GET /api/admin/attendance/kiosk?locationId= */
export type KioskList = { location: AttendanceLocation; requirePin: boolean; people: KioskPerson[] }

export type KioskAction = 'check-in' | 'check-out'

/** What a name tile shows and what tapping it does (null: nothing left to mark today). */
export function kioskTile(today: KioskToday | null): { label: string; tone: BadgeTone; action: KioskAction | null } {
  if (!today) return { label: 'Not marked', tone: 'neutral', action: 'check-in' }
  if (today.status === 'APPROVED') return { label: 'Approved', tone: 'success', action: null }
  if (today.status === 'REJECTED') return { label: 'Rejected', tone: 'critical', action: null }
  if (today.checkOutAt) return { label: `Checked out ${istTime(today.checkOutAt)}`, tone: 'info', action: null }
  return { label: `Checked in ${istTime(today.checkInAt)}`, tone: 'attention', action: 'check-out' }
}

export const PIN_MIN = 4
export const PIN_MAX = 6

/** Next PIN after a keypad press: a digit appends (up to PIN_MAX), "back" removes one, "clear" empties. Other keys do nothing. */
export function pinInput(pin: string, key: string): string {
  if (/^\d$/.test(key)) return pin.length < PIN_MAX ? pin + key : pin
  if (key === 'back') return pin.slice(0, -1)
  if (key === 'clear') return ''
  return pin
}

/** Keyboard key to keypad key: digits, Backspace and Delete. */
export const pinKeyFromKeyboard = (key: string) =>
  /^\d$/.test(key) ? key : key === 'Backspace' ? 'back' : key === 'Delete' ? 'clear' : null

export const pinComplete = (pin: string) => pin.length >= PIN_MIN && pin.length <= PIN_MAX && /^\d+$/.test(pin)

/** Clock time in IST for confirm prompts, e.g. "6:03 pm". */
export const istTime12 = (iso: string) =>
  new Date(iso)
    .toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })
    .toLowerCase()

/** Hours from `fromIso` to `nowMs`, never negative, to the minute. */
export function elapsedHours(fromIso: string, nowMs: number): number {
  const minutes = Math.max(0, Math.floor((nowMs - new Date(fromIso).getTime()) / 60_000))
  return minutes / 60
}

/** Today's record when the person is checked in and can still check out (pending, no check-out yet), else null. */
export function openShift(data: Pick<MyAttendance, 'today' | 'records'> | undefined): AttendanceRecord | null {
  const record = data?.records.find((r) => r.date === data.today)
  return record && !record.checkOutAt && record.status === 'PENDING' ? record : null
}
