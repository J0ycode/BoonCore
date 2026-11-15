import { describe, expect, it } from 'vitest'
import { isoToIstInput, istInputToIso, moveId, slugify } from './cms.ts'

describe('cms helpers', () => {
  it('round-trips datetime-local values as IST', () => {
    expect(isoToIstInput('2026-11-14T04:30:00.000Z')).toBe('2026-11-14T10:00')
    expect(istInputToIso('2026-11-14T10:00')).toBe('2026-11-14T10:00:00+05:30')
    expect(new Date(istInputToIso('2026-11-14T10:00')!).toISOString()).toBe('2026-11-14T04:30:00.000Z')
    expect(isoToIstInput(null)).toBe('')
    expect(istInputToIso('')).toBeNull()
  })

  it('moves ids up and down within bounds', () => {
    expect(moveId([1, 2, 3], 1, -1)).toEqual([2, 1, 3])
    expect(moveId([1, 2, 3], 1, 1)).toEqual([1, 3, 2])
    expect(moveId([1, 2, 3], 0, -1)).toEqual([1, 2, 3])
  })

  it('slugifies titles', () => {
    expect(slugify('Returns & Refunds!')).toBe('returns-refunds')
  })
})
