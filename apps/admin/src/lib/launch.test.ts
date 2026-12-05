import { describe, expect, it } from 'vitest'
import { fromIstInput, launchDayShort, toIstInput } from './launch.ts'

describe('launch time in India time', () => {
  it('round-trips the 15 Dec 2026 00:00 IST default', () => {
    expect(toIstInput('2026-12-14T18:30:00.000Z')).toBe('2026-12-15T00:00')
    expect(fromIstInput('2026-12-15T00:00')).toBe('2026-12-14T18:30:00.000Z')
    expect(launchDayShort('2026-12-14T18:30:00.000Z')).toBe('15 Dec')
  })

  it('rejects an incomplete value', () => {
    expect(fromIstInput('')).toBeNull()
    expect(fromIstInput('2026-12-15')).toBeNull()
  })
})
