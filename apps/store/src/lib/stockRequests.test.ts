import { describe, expect, it } from 'vitest'
import { approvePlan, notificationsNavLabel } from './stockRequests.ts'

describe('approvePlan', () => {
  const lines = [{ id: 1, qty: 4 }, { id: 2, qty: 3 }]
  it('sends everything asked by default', () => {
    expect(approvePlan(lines, {})).toEqual({ lines: [{ lineId: 1, qty: 4 }, { lineId: 2, qty: 3 }], total: 7, full: true })
  })
  it('clamps edits and marks a partial send', () => {
    expect(approvePlan(lines, { 1: '9', 2: '1' })).toEqual({ lines: [{ lineId: 1, qty: 4 }, { lineId: 2, qty: 1 }], total: 5, full: false })
    expect(approvePlan(lines, { 1: '', 2: '-2' })).toEqual({ lines: [{ lineId: 1, qty: 0 }, { lineId: 2, qty: 0 }], total: 0, full: false })
  })
})

describe('notificationsNavLabel', () => {
  it('shows the unread count', () => {
    expect(notificationsNavLabel(0)).toBe('Notifications')
    expect(notificationsNavLabel(3)).toBe('Notifications (3)')
    expect(notificationsNavLabel(120)).toBe('Notifications (99+)')
  })
})
