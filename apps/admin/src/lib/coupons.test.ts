import { describe, expect, it } from 'vitest'
import { couponSummary, emptyCouponForm, formToInput, generateCode, type CouponForm } from './coupons.ts'

const none = { minSubtotal: 0, minQuantity: 0, maxDiscount: null, firstOrderOnly: false, perCustomerLimit: null }
const form = (patch: Partial<CouponForm>): CouponForm => ({ ...emptyCouponForm(new Date('2026-11-21T06:30:00Z')), code: 'SAVE10', value: '10', ...patch })

describe('couponSummary', () => {
  it('reads like the Shopify list', () => {
    expect(couponSummary({ ...none, type: 'PERCENT', value: 10, minSubtotal: 99_900 })).toBe('10% off on orders of ₹999 or more')
    expect(couponSummary({ ...none, type: 'FLAT', value: 20_000, minQuantity: 3, perCustomerLimit: 1 })).toBe('₹200 off on 3 or more items · One per customer')
    expect(couponSummary({ ...none, type: 'FREE_SHIPPING', value: 0, firstOrderOnly: true })).toBe('Free delivery on every order · First order only')
    expect(couponSummary({ ...none, type: 'PERCENT', value: 15, maxDiscount: 50_000, perCustomerLimit: 2 })).toBe('15% off on every order · up to ₹500 · 2 per customer')
  })
})

describe('generateCode', () => {
  it('makes 10 unambiguous capitals and digits', () => {
    const code = generateCode()
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{10}$/)
    expect(generateCode()).not.toBe(code)
  })
})

describe('formToInput', () => {
  it('turns rupees into paise, IST into an offset instant and clears unused fields', () => {
    const res = formToInput(form({ code: ' save-10 ', type: 'FLAT', value: '150.50', minRequirement: 'SUBTOTAL', minSubtotal: '999', minQuantity: '4', maxDiscount: '100' }))
    expect(res).toEqual({
      input: expect.objectContaining({
        code: 'SAVE-10',
        value: 15_050,
        minSubtotal: 99_900,
        minQuantity: 0,
        maxDiscount: null,
        startsAt: '2026-11-21T12:00:00+05:30',
        endsAt: null,
        note: null,
      }),
    })
  })

  it('sends free shipping with no value and limits only when ticked', () => {
    const res = formToInput(form({ type: 'FREE_SHIPPING', value: 'abc', usageLimit: '5', limitPerCustomer: true, perCustomerLimit: '1' }))
    expect(res).toEqual({ input: expect.objectContaining({ type: 'FREE_SHIPPING', value: 0, usageLimit: null, perCustomerLimit: 1 }) })
  })

  it('names the first problem', () => {
    expect(formToInput(form({ code: 'A B' }))).toEqual({ error: expect.stringContaining('code') })
    expect(formToInput(form({ value: '101' }))).toEqual({ error: 'Enter a whole percentage from 1 to 100.' })
    expect(formToInput(form({ minRequirement: 'QUANTITY', minQuantity: '0' }))).toEqual({ error: 'Enter a minimum quantity from 1 to 1000 items.' })
    expect(formToInput(form({ endsAt: '2026-11-20T10:00' }))).toEqual({ error: 'The end date must be after the start date.' })
  })
})
