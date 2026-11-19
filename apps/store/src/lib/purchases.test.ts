import { describe, expect, it } from 'vitest'
import type { StaffUser } from './api.ts'
import { canManagePurchases, uploadProblems } from './purchases.ts'

const user = (role: StaffUser['role']): StaffUser => ({ id: 1, name: 'x', username: 'x', role, canSendOtp: false, allowedLocationIds: null })

describe('purchase bill helpers', () => {
  it('shows bills to owner and developer only', () => {
    expect(['DEVELOPER', 'OWNER', 'STORE_STAFF', 'STAFF'].map((r) => canManagePurchases(user(r as StaffUser['role'])))).toEqual([true, true, false, false])
  })

  it('checks chosen files before upload', () => {
    expect(uploadProblems([])).toEqual(['Choose a photo or PDF of the bill.'])
    expect(uploadProblems([{ name: 'bill.heic', size: 3e6, type: '' }])).toEqual([])
    expect(uploadProblems([{ name: 'notes.txt', size: 10, type: 'text/plain' }])).toEqual(['notes.txt is not a photo or PDF.'])
    expect(uploadProblems([{ name: 'big.pdf', size: 16 * 1024 * 1024, type: 'application/pdf' }])).toEqual(['big.pdf is larger than 15 MB.'])
  })
})
