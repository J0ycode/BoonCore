import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AttendancePortal } from './Attendance.tsx'
import { formatHours, monthDays, monthRows, monthTotals, shiftMonth, type AttendanceRecord, type MyAttendance } from './attendance.ts'

const record = (date: string, status: AttendanceRecord['status'], hours: number, out = true): AttendanceRecord => ({
  id: Number(date.slice(-2)),
  date,
  status,
  checkInAt: `${date}T03:30:00.000Z`,
  checkOutAt: out ? `${date}T11:30:00.000Z` : null,
  hours,
  note: null,
  reviewNote: null,
  reviewedAt: null,
  reviewerName: null,
  location: { id: 1, name: 'Main shop', code: 'S1' },
})

describe('attendance month helpers', () => {
  it('lists every day of a month, leap years included', () => {
    expect(monthDays('2028-02')).toHaveLength(29)
    expect(monthDays('2026-11').at(-1)).toBe('2026-11-30')
  })

  it('moves across year ends', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
  })

  it('marks past days without a record absent, but not today, the future or before joining', () => {
    const days = monthRows('2026-11', [record('2026-11-04', 'APPROVED', 8)], '2026-11-06', '2026-11-03')
    expect(days.slice(0, 7).map((d) => d.status)).toEqual(['NONE', 'NONE', 'ABSENT', 'APPROVED', 'ABSENT', 'UPCOMING', 'UPCOMING'])
  })

  it('totals present and hours from approved days only', () => {
    const records = [
      record('2026-10-01', 'APPROVED', 8),
      record('2026-10-02', 'APPROVED', 4.5),
      record('2026-10-03', 'PENDING', 9),
      record('2026-10-04', 'REJECTED', 0, false),
    ]
    const totals = monthTotals(monthRows('2026-10', records, '2026-11-15', '2026-01-01'))
    expect(totals).toEqual({ present: 2, pending: 1, rejected: 1, absent: 27, hours: 12.5 })
  })

  it('formats hours as hours and minutes', () => {
    expect(formatHours(8)).toBe('8h')
    expect(formatHours(4.5)).toBe('4h 30m')
  })
})

describe('AttendancePortal', () => {
  const data: MyAttendance = {
    month: '2026-11',
    today: '2026-11-15',
    joinedOn: '2026-11-01',
    records: [record('2026-11-14', 'APPROVED', 8)],
    locations: [{ id: 1, name: 'Main shop', code: 'S1' }],
  }
  const render = (over: Partial<MyAttendance> = {}) =>
    renderToStaticMarkup(
      <AttendancePortal
        month="2026-11"
        onMonthChange={() => undefined}
        data={{ ...data, ...over }}
        loading={false}
        loadError={false}
        onRetry={() => undefined}
        onCheckIn={() => undefined}
        onCheckOut={() => undefined}
        busy={false}
        actionError={null}
      />,
    )

  it('offers check-in with a labelled location picker when today has no record', () => {
    const html = render()
    expect(html).toContain('Check in')
    expect(html).toContain('Location')
    expect(html).toContain('Approved')
    expect(html).toContain('Absent')
  })

  it('offers check-out once checked in', () => {
    const html = render({ records: [{ ...record('2026-11-15', 'PENDING', 0, false) }] })
    expect(html).toContain('Check out')
    expect(html).not.toContain('>Check in<')
  })
})
