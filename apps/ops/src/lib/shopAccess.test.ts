import { describe, expect, it } from 'vitest'
import { durationText, historyLabel } from './shopAccess.ts'

describe('shop access labels', () => {
  it('describes the requested duration', () => {
    expect(durationText(null)).toBe('Today only')
    expect(durationText(1)).toBe('1 hour')
    expect(durationText(4)).toBe('4 hours')
  })

  it('names revoked, expired and withdrawn requests', () => {
    const now = Date.parse('2026-11-16T10:00:00Z')
    expect(historyLabel({ status: 'CANCELLED', revokedAt: '2026-11-16T09:00:00Z', validUntil: null }, now)).toBe('Revoked')
    expect(historyLabel({ status: 'CANCELLED', revokedAt: null, validUntil: null }, now)).toBe('Withdrawn')
    expect(historyLabel({ status: 'APPROVED', revokedAt: null, validUntil: '2026-11-16T09:59:00Z' }, now)).toBe('Expired')
    expect(historyLabel({ status: 'APPROVED', revokedAt: null, validUntil: '2026-11-16T11:00:00Z' }, now)).toBe('Active')
    expect(historyLabel({ status: 'DENIED', revokedAt: null, validUntil: null }, now)).toBe('Denied')
  })
})
