import { describe, expect, it } from 'vitest'
import { istToday, returnBlocked } from './ReturnPanel.tsx'

describe('3-day return rule', () => {
  const receipt = { returnBy: '2026-11-20' }

  it('lets staff return up to and including the last day, and owners any day', () => {
    expect(returnBlocked(receipt, true, '2026-11-20')).toBe(false)
    expect(returnBlocked(receipt, true, '2026-11-21')).toBe(true)
    expect(returnBlocked(receipt, false, '2026-12-31')).toBe(false)
    expect(returnBlocked(undefined, true, '2026-12-31')).toBe(false)
  })

  it('reads today in IST', () => {
    expect(istToday(new Date('2026-11-17T19:00:00Z'))).toBe('2026-11-18')
    expect(istToday(new Date('2026-11-17T18:00:00Z'))).toBe('2026-11-17')
  })
})
