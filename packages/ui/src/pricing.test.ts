import { describe, expect, it } from 'vitest'
import { discountPercent } from './pricing.ts'

describe('discountPercent', () => {
  it('rounds the MRP-to-price difference to a whole percent', () => {
    expect(discountPercent(99_900, 129_900)).toBe(23)
    expect(discountPercent(33_300, 50_000)).toBe(33)
  })

  it('is 0 when the price is at or above MRP, or MRP is 0', () => {
    expect(discountPercent(50_000, 50_000)).toBe(0)
    expect(discountPercent(60_000, 50_000)).toBe(0)
    expect(discountPercent(0, 0)).toBe(0)
  })
})
