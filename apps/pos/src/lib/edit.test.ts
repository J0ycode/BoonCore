import { describe, expect, it } from 'vitest'
import { editMinutesLeft } from './pos.ts'

describe('editMinutesLeft', () => {
  it('counts down from when the data loaded, in whole minutes rounded up', () => {
    const loadedAt = 1_000_000
    expect(editMinutesLeft(42 * 60_000, loadedAt, loadedAt)).toBe(42)
    expect(editMinutesLeft(42 * 60_000, loadedAt, loadedAt + 30_000)).toBe(42)
    expect(editMinutesLeft(42 * 60_000, loadedAt, loadedAt + 60_000)).toBe(41)
  })

  it('is 0 once the window has run out or the bill cannot be edited', () => {
    expect(editMinutesLeft(60_000, 0, 61_000)).toBe(0)
    expect(editMinutesLeft(0, 0, 0)).toBe(0)
  })
})
