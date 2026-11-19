import { describe, expect, it } from 'vitest'
import type { StaffUser } from './api.ts'
import { canAddFrom, canManagePurchases, closeProblems, suggestSku, uploadProblems } from './purchases.ts'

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

  it('lists what blocks closing a bill', () => {
    const ok = { supplierId: 1, billNumber: 'GBT/1', billDate: '2026-11-12', locationId: 1, items: [{ received: true, variantId: 7 }, { received: false, variantId: null }] }
    expect(closeProblems(ok)).toEqual([])
    expect(closeProblems({ ...ok, supplierId: null, newSupplierName: 'New Dealer' })).toEqual([])
    expect(closeProblems({ ...ok, items: [{ received: false, variantId: 7 }] })).toEqual([])
    expect(closeProblems({ supplierId: null, billNumber: ' ', billDate: '', locationId: null, items: [{ received: false, variantId: null }] })).toEqual([
      'Pick the supplier.',
      'Enter the bill number.',
      'Enter the purchase date.',
      'Pick where the stock goes.',
      'Add at least one product from this bill.',
    ])
  })

  it('offers only read drafts with a location for adding products', () => {
    const loc = { id: 1, name: 'Store room', code: 'MAIN' }
    expect(canAddFrom({ status: 'DRAFT', extractStatus: 'DONE', location: loc })).toBe(true)
    expect(canAddFrom({ status: 'DRAFT', extractStatus: 'FAILED', location: loc })).toBe(true)
    expect(canAddFrom({ status: 'DRAFT', extractStatus: 'RUNNING', location: loc })).toBe(false)
    expect(canAddFrom({ status: 'DRAFT', extractStatus: 'DONE', location: null })).toBe(false)
    expect(canAddFrom({ status: 'VERIFIED', extractStatus: 'DONE', location: loc })).toBe(false)
  })

  it('suggests a SKU from the name and size', () => {
    expect(suggestSku('Cotton Jabla Set', '0-3M')).toBe('COTJABSET-03M')
    expect(suggestSku('  ', 'Free size')).toBe('ITEM-FREESIZE')
    expect(suggestSku('Swaddle', '')).toBe('SWA')
  })
})
