import { describe, expect, it } from 'vitest'
import { ApiError } from './api.ts'
import { POLL_TIMEOUT_MS, paymentOutcome, stockProblems } from './orders.ts'
import { starFills, validateReview } from './reviews.ts'

describe('paymentOutcome', () => {
  it('keeps polling while pending or unknown, then gives up after the timeout', () => {
    expect(paymentOutcome(undefined, 0)).toBe('polling')
    expect(paymentOutcome('PENDING_PAYMENT', POLL_TIMEOUT_MS - 1)).toBe('polling')
    expect(paymentOutcome('PENDING_PAYMENT', POLL_TIMEOUT_MS)).toBe('pending')
    expect(paymentOutcome(undefined, POLL_TIMEOUT_MS + 5000)).toBe('pending')
  })

  it('treats any post-payment status as paid and cancelled/expired as failed', () => {
    for (const s of ['PAID', 'PACKED', 'SHIPPED', 'DELIVERED'] as const) expect(paymentOutcome(s, 0)).toBe('paid')
    expect(paymentOutcome('CANCELLED', 0)).toBe('failed')
    expect(paymentOutcome('EXPIRED', 99_999)).toBe('failed')
  })
})

describe('stockProblems', () => {
  it('reads problems only from a 409 ApiError', () => {
    const problems = [{ variantId: 4, available: 1 }]
    expect(stockProblems(new ApiError(409, 'Out of stock', { problems }))).toEqual(problems)
    expect(stockProblems(new ApiError(400, 'Bad', { problems }))).toEqual([])
    expect(stockProblems(new ApiError(409, 'Out of stock'))).toEqual([])
    expect(stockProblems(new Error('x'))).toEqual([])
  })
})

describe('starFills', () => {
  it('rounds to the nearest half star and clamps to 0-5', () => {
    expect(starFills(4.3)).toEqual([1, 1, 1, 1, 0.5])
    expect(starFills(4.2)).toEqual([1, 1, 1, 1, 0])
    expect(starFills(1)).toEqual([1, 0, 0, 0, 0])
    expect(starFills(7)).toEqual([1, 1, 1, 1, 1])
    expect(starFills(-1)).toEqual([0, 0, 0, 0, 0])
  })
})

describe('validateReview', () => {
  const ok = { rating: 5, title: '', body: 'Soft and fits well.' }
  it('accepts a valid review', () => expect(validateReview(ok)).toBeNull())
  it('rejects missing rating, short body and angle brackets', () => {
    expect(validateReview({ ...ok, rating: 0 })).toMatch(/rating/)
    expect(validateReview({ ...ok, body: 'short     ' })).toMatch(/at least 10/)
    expect(validateReview({ ...ok, body: 'nice <b>bold</b> fit' })).toMatch(/< and >/)
    expect(validateReview({ ...ok, title: 'x'.repeat(121) })).toMatch(/120/)
  })
})
