import { describe, expect, it } from 'vitest'
import { formatPaise, parseRupees } from './format.ts'

describe('formatPaise', () => {
  it('formats whole and fractional rupees in Indian grouping', () => {
    expect(formatPaise(129_900)).toBe('₹1,299')
    expect(formatPaise(12_345_650)).toBe('₹1,23,456.50')
  })
})

describe('parseRupees', () => {
  it('parses rupee text to paise', () => {
    expect(parseRupees('1,299')).toBe(129_900)
    expect(parseRupees('₹ 49.5')).toBe(4_950)
  })
  it('rejects invalid amounts', () => {
    expect(parseRupees('')).toBeNull()
    expect(parseRupees('-5')).toBeNull()
    expect(parseRupees('1.234')).toBeNull()
  })
})
