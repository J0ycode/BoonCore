import { describe, expect, it } from 'vitest'
import type { StaffUser } from './api.ts'
import {
  canManagePurchases,
  draftItems,
  expectedAmount,
  isLowConfidence,
  lineAddsUp,
  newDraftItem,
  toItemInput,
  totalsCheck,
  uploadProblems,
  verifyProblems,
  type BillItem,
} from './purchases.ts'

const user = (role: StaffUser['role']): StaffUser => ({ id: 1, name: 'x', username: 'x', role, canSendOtp: false, allowedLocationIds: null })

const item = (over: Partial<BillItem> = {}): BillItem => ({
  id: 1,
  line: 1,
  description: 'Cotton Jabla Set',
  hsn: '61112000',
  qty: 12,
  unit: 'PCS',
  unitCost: 15_000,
  mrp: 35_000,
  sellingPrice: 30_000,
  discountPct: null,
  taxPct: null,
  amount: 180_000,
  variantId: 7,
  updateMrp: false,
  updatePrice: false,
  cellConfidence: { qty: 54, amount: 96 },
  variant: { id: 7, sku: 'J-1', label: '0-3M', mrp: 35_000, price: 30_000, product: { id: 3, name: 'Jabla' } },
  ...over,
})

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

  it('flags low-confidence cells only', () => {
    expect(isLowConfidence(item(), 'qty')).toBe(true)
    expect(isLowConfidence(item(), 'amount')).toBe(false)
    expect(isLowConfidence(item({ cellConfidence: null }), 'qty')).toBe(false)
  })

  it('checks lines and totals with GST and discounts', () => {
    expect(lineAddsUp({ qty: 20, unitCost: 52_000, discountPct: 0, taxPct: 12, amount: 1_164_800 })).toBe(true)
    expect(lineAddsUp({ qty: 6, unitCost: 24_000, discountPct: 5, taxPct: null, amount: 136_800 })).toBe(true)
    expect(lineAddsUp({ qty: 6, unitCost: 24_000, discountPct: null, taxPct: null, amount: 100_000 })).toBe(false)
    expect(lineAddsUp({ qty: 6, unitCost: null, discountPct: null, taxPct: null, amount: 100_000 })).toBeNull()
    expect(expectedAmount({ qty: 12, unitCost: 19_000, discountPct: 10, taxPct: 18 })).toBe(242_136)
    expect(totalsCheck([{ amount: 180_000, qty: 12 }, { amount: 136_800, qty: 6 }], 316_850)).toEqual({ sum: 316_800, units: 18, diff: 50, ok: true })
    expect(totalsCheck([{ amount: 180_000, qty: 12 }], 200_000).ok).toBe(false)
    expect(totalsCheck([], null).ok).toBeNull()
  })

  it('round-trips draft rows and numbers new rows after the highest line', () => {
    const rows = draftItems({ items: [item(), item({ id: 2, line: 4, variant: null, variantId: null })] })
    expect(rows.map((r) => [r.key, r.variantName])).toEqual([['line-1', 'Jabla · 0-3M'], ['line-4', null]])
    expect(newDraftItem(rows)).toMatchObject({ line: 5, key: 'line-5', qty: 1, variantId: null })
    const sent = toItemInput(rows[0])
    expect(sent).not.toHaveProperty('key')
    expect(sent).not.toHaveProperty('variantName')
    expect(sent).toMatchObject({ line: 1, qty: 12, cellConfidence: { qty: 54, amount: 96 } })
  })

  it('lists what blocks verifying', () => {
    const ok = { supplierId: 1, billNumber: 'GBT/1', billDate: '2026-11-12', locationId: 1, items: [{ line: 1, variantId: 7, qty: 2, mrp: 100, sellingPrice: 90, updateMrp: true, updatePrice: true }] }
    expect(verifyProblems(ok)).toEqual([])
    expect(verifyProblems({ ...ok, supplierId: null, newSupplierName: 'New Dealer' })).toEqual([])
    expect(
      verifyProblems({ supplierId: null, billNumber: ' ', billDate: '', locationId: null, items: [{ line: 3, variantId: null, qty: 1, mrp: 100, sellingPrice: 150, updateMrp: true, updatePrice: true }] }),
    ).toEqual([
      'Pick the supplier.',
      'Enter the bill number.',
      'Enter the purchase date.',
      'Pick where the stock goes.',
      'Match line 3 to a product.',
      'Line 3: selling price cannot be above MRP.',
    ])
  })
})
