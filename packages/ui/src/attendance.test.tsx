import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AttendancePortal } from './Attendance.tsx'
import {
  elapsedHours,
  formatHours,
  istTime12,
  kioskTile,
  markedByText,
  monthDays,
  monthRows,
  monthTotals,
  openShift,
  pinComplete,
  pinInput,
  pinKeyFromKeyboard,
  shiftMonth,
  type AttendanceRecord,
  type MyAttendance,
} from './attendance.ts'
import { AttendanceKiosk, PinPad } from './AttendanceKiosk.tsx'
import { ShiftControl, checkOutPrompt, checkedOutMessage } from './AttendanceCheckOut.tsx'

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
  markedVia: 'self',
  markedByName: 'Asha',
  markedFromApp: 'pos',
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

describe('attendance kiosk', () => {
  // 03:42Z and 12:33Z are 09:12 and 18:03 IST.
  const inAt = '2026-11-15T03:42:00.000Z'
  const outAt = '2026-11-15T12:33:00.000Z'

  it("maps today's record to the tile status and the action a tap takes", () => {
    expect(kioskTile(null)).toEqual({ label: 'Not marked', tone: 'neutral', action: 'check-in' })
    expect(kioskTile({ status: 'PENDING', checkInAt: inAt, checkOutAt: null })).toMatchObject({ label: 'Checked in 09:12', action: 'check-out' })
    expect(kioskTile({ status: 'PENDING', checkInAt: inAt, checkOutAt: outAt })).toMatchObject({ label: 'Checked out 18:03', action: null })
    expect(kioskTile({ status: 'APPROVED', checkInAt: inAt, checkOutAt: null })).toMatchObject({ label: 'Approved', action: null })
    expect(kioskTile({ status: 'REJECTED', checkInAt: inAt, checkOutAt: outAt })).toMatchObject({ label: 'Rejected', action: null })
  })

  it('builds a PIN from keypad presses, capped at 6 digits', () => {
    const typed = ['1', '2', 'x', '3', '4', '5', '6', '7'].reduce(pinInput, '')
    expect(typed).toBe('123456')
    expect(pinInput('123', 'back')).toBe('12')
    expect(pinInput('', 'back')).toBe('')
    expect(pinInput('123', 'clear')).toBe('')
    expect([pinComplete('123'), pinComplete('1234'), pinComplete('123456'), pinComplete('12a4')]).toEqual([false, true, true, false])
    expect([pinKeyFromKeyboard('7'), pinKeyFromKeyboard('Backspace'), pinKeyFromKeyboard('Delete'), pinKeyFromKeyboard('a')]).toEqual([
      '7',
      'back',
      'clear',
      null,
    ])
  })

  it('says who marked a record', () => {
    expect(markedByText({ markedVia: 'kiosk', markedByName: 'Asha' })).toBe('Marked by Asha (kiosk)')
    expect(markedByText({ markedVia: 'self', markedByName: 'Ravi' })).toBe('Self')
  })

  it('renders a tile per person with initials, name and status, and masks the PIN', () => {
    const html = renderToStaticMarkup(
      <AttendanceKiosk
        data={{
          location: { id: 1, name: 'Store 1', code: 'S1' },
          requirePin: false,
          people: [
            { id: 1, name: 'Ravi Kumar', initials: 'RK', role: 'STAFF', hasPin: false, today: null },
            { id: 2, name: 'Asha', initials: 'A', role: 'STORE_STAFF', hasPin: true, today: { status: 'APPROVED', checkInAt: inAt, checkOutAt: null } },
          ],
        }}
        loading={false}
        loadError={false}
        onRetry={() => {}}
        onMark={() => Promise.reject(new Error('unused'))}
      />,
    )
    expect(html).toContain('Ravi Kumar')
    expect(html).toContain('Not marked')
    expect(html).toContain('RK')
    expect(html).toContain('at Store 1')
    expect(html.match(/<button[^>]* disabled=""/g)).toHaveLength(1)
    const pad = renderToStaticMarkup(<PinPad value="12" onChange={() => {}} />)
    expect(pad).not.toContain('>12<')
    expect(pad).toContain('2 PIN digits entered')
  })
})

describe('check-out', () => {
  it('asks to confirm with the name and a 12-hour IST time', () => {
    expect(istTime12('2026-11-15T12:33:00.000Z')).toBe('6:03 pm')
    expect(checkOutPrompt('Priya', Date.parse('2026-11-15T12:33:00.000Z'))).toBe('Check out Priya at 6:03 pm?')
  })

  it('counts elapsed hours to the minute and never below zero', () => {
    const inAt = '2026-11-15T03:42:00.000Z'
    expect(elapsedHours(inAt, Date.parse('2026-11-15T06:12:30.000Z'))).toBe(2.5)
    expect(elapsedHours(inAt, Date.parse('2026-11-15T03:00:00.000Z'))).toBe(0)
  })

  it('finds an open shift only for a pending record today without a check-out', () => {
    const today = '2026-11-15'
    expect(openShift({ today, records: [record(today, 'PENDING', 0, false)] })?.date).toBe(today)
    expect(openShift({ today, records: [record(today, 'PENDING', 8)] })).toBeNull()
    expect(openShift({ today, records: [record(today, 'REJECTED', 0, false)] })).toBeNull()
    expect(openShift({ today, records: [record('2026-11-14', 'PENDING', 0, false)] })).toBeNull()
    expect(openShift(undefined)).toBeNull()
  })

  it('says when and how long on success', () => {
    expect(checkedOutMessage('Priya', record('2026-11-15', 'PENDING', 8))).toBe('Priya checked out at 17:00 · 8h worked')
  })

  it('shows "Checked in since … · Check out" in the header only while checked in', () => {
    const open = renderToStaticMarkup(<ShiftControl name="Priya" shift={record('2026-11-15', 'PENDING', 0, false)} onCheckOut={() => Promise.reject(new Error('unused'))} />)
    expect(open).toContain('Checked in since 09:00 ·')
    expect(open).toContain('aria-label="Checked in since 09:00. Check out"')
    const closed = renderToStaticMarkup(<ShiftControl name="Priya" shift={null} onCheckOut={() => Promise.reject(new Error('unused'))} />)
    expect(closed).not.toContain('Check out')
  })

  it('puts a Check out button on checked-in kiosk tiles only', () => {
    const html = renderToStaticMarkup(
      <AttendanceKiosk
        data={{
          location: { id: 1, name: 'Store 1', code: 'S1' },
          requirePin: true,
          people: [
            { id: 1, name: 'Priya', initials: 'P', role: 'STAFF', hasPin: true, today: { status: 'PENDING', checkInAt: '2026-11-15T03:42:00.000Z', checkOutAt: null } },
            { id: 2, name: 'Ravi', initials: 'R', role: 'STAFF', hasPin: true, today: null },
          ],
        }}
        loading={false}
        loadError={false}
        onRetry={() => {}}
        onMark={() => Promise.reject(new Error('unused'))}
      />,
    )
    expect(html).toContain('aria-label="Priya, Checked in 09:12. Check out"')
    expect(html.match(/>Check out</g)).toHaveLength(1)
  })
})
