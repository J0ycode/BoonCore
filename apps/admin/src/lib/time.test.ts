import { describe, expect, it } from 'vitest'
import { formatAge, formatTimeLeft } from './time.ts'

describe('formatAge', () => {
  it('formats seconds, minutes and hours', () => {
    expect(formatAge(0, 30_000)).toBe('just now')
    expect(formatAge(0, 125_000)).toBe('2 min ago')
    expect(formatAge(0, 2 * 3_600_000)).toBe('2 h ago')
    expect(formatAge(10_000, 0)).toBe('just now')
  })
})

describe('formatTimeLeft', () => {
  it('formats m:ss and returns null once expired', () => {
    expect(formatTimeLeft(65_000, 0)).toBe('1:05')
    expect(formatTimeLeft(1_000, 500)).toBe('0:01')
    expect(formatTimeLeft(1_000, 1_000)).toBeNull()
    expect(formatTimeLeft(0, 5_000)).toBeNull()
  })
})
