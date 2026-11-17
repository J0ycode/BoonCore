import { describe, expect, it } from 'vitest'
import { deliveryEstimate, stateForPincode } from './pincode.ts'

describe('stateForPincode', () => {
  it('maps postal circles and the special 3-digit areas', () => {
    expect(stateForPincode('682001')).toBe('Kerala')
    expect(stateForPincode('110001')).toBe('Delhi')
    expect(stateForPincode('560001')).toBe('Karnataka')
    expect(stateForPincode('500001')).toBe('Telangana')
    expect(stateForPincode('403001')).toBe('Goa')
    expect(stateForPincode('834001')).toBe('Jharkhand')
    expect(stateForPincode('248001')).toBe('Uttarakhand')
    expect(stateForPincode('160017')).toBe('Chandigarh')
  })

  it('returns null for incomplete or unknown PINs', () => {
    expect(stateForPincode('68200')).toBeNull()
    expect(stateForPincode('012345')).toBeNull()
    expect(stateForPincode('990001')).toBeNull()
  })
})

describe('deliveryEstimate', () => {
  it('counts calendar days in IST', () => {
    const now = new Date('2026-11-17T20:00:00Z') // 18 Nov 01:30 IST
    expect(deliveryEstimate({ min: 3, max: 7 }, now)).toBe('21 Nov – 25 Nov')
    expect(deliveryEstimate({ min: 2, max: 2 }, now)).toBe('20 Nov')
  })
})
