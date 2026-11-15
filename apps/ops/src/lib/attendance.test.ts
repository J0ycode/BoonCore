import { describe, expect, it } from 'vitest'
import { cellSymbol, reportCsvRows, reportTotals, type AttendanceReport } from './attendance.ts'
import { moveItem } from './posSettings.ts'

const report: AttendanceReport = {
  month: '2026-11',
  today: '2026-11-04',
  days: ['2026-11-01', '2026-11-02', '2026-11-03'],
  staff: [
    {
      id: 1,
      name: 'Asha',
      username: 'asha',
      role: 'STAFF',
      active: true,
      joinedOn: '2026-01-01',
      cells: { '2026-11-01': 'APPROVED', '2026-11-02': 'PENDING' },
      kiosk: { '2026-11-02': 'Asha' },
      summary: { present: 1, pending: 1, rejected: 0, absent: 1, hours: 8.25 },
    },
    {
      id: 2,
      name: 'Ravi',
      username: 'ravi',
      role: 'STORE_STAFF',
      active: true,
      joinedOn: '2026-01-01',
      cells: { '2026-11-03': 'REJECTED' },
      kiosk: {},
      summary: { present: 0, pending: 0, rejected: 1, absent: 2, hours: 0 },
    },
  ],
}

describe('attendance report helpers', () => {
  it('maps statuses to grid symbols, blank for no record', () => {
    expect([cellSymbol('APPROVED'), cellSymbol('PENDING'), cellSymbol('REJECTED'), cellSymbol(undefined)]).toEqual(['✓', '?', '✗', ''])
  })

  it('builds one CSV row per staff member with a column per day and the totals', () => {
    const rows = reportCsvRows(report)
    expect(rows[0]).toEqual(['Staff', 'Username', 'Role', '01', '02', '03', 'Present', 'Pending', 'Rejected', 'Absent', 'Hours'])
    expect(rows[1]).toEqual(['Asha', 'asha', 'STAFF', 'P', '?', '', 1, 1, 0, 1, 8.25])
    expect(rows[2]).toEqual(['Ravi', 'ravi', 'STORE_STAFF', '', '', 'R', 0, 0, 1, 2, 0])
  })

  it('totals every staff row', () => {
    expect(reportTotals(report.staff)).toEqual({ present: 1, pending: 1, rejected: 1, absent: 3, hours: 8.25 })
  })
})

describe('moveItem', () => {
  it('moves an item and clamps at the ends', () => {
    expect(moveItem(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b'])
    expect(moveItem(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c'])
  })
})
