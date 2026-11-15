import { describe, expect, it } from 'vitest'
import { canUse } from './access.ts'
import type { StaffUser } from './api.ts'

describe('developer access', () => {
  const user = (role: StaffUser['role']): StaffUser => ({ id: 1, name: 'x', username: 'x', role, canSendOtp: true, allowedLocationIds: null })
  it('is limited to DEVELOPER', () => {
    expect(canUse(user('DEVELOPER'), 'developer')).toBe(true)
    expect(canUse(user('OWNER'), 'developer')).toBe(false)
    expect(canUse(user('OWNER'), 'orders')).toBe(true)
    expect(canUse(user('STORE_STAFF'), 'developer')).toBe(false)
    expect(canUse(user('STAFF'), 'developer')).toBe(false)
  })
})
