import { describe, expect, it } from 'vitest'
import { canEditEntry, canVoid, cashTotals, expectedCash, validateCashForm } from './cash.ts'
import type { CashEntry } from './pos.ts'

const entry = (over: Partial<CashEntry>): CashEntry => ({
  id: 1,
  day: '2026-11-15',
  type: 'EXPENSE',
  category: 'TEA_SNACKS',
  categoryLabel: 'Tea & snacks',
  amount: 12_000,
  note: null,
  createdById: 7,
  createdByName: 'Asha',
  approverName: null,
  createdAt: '2026-11-15T05:00:00.000Z',
  voidedAt: null,
  voidedByName: null,
  voidReason: null,
  editedAt: null,
  editedByName: null,
  editMsLeft: 0,
  ...over,
})

describe('cash math', () => {
  it('cash-totals by type and leaves out voided entries', () => {
    const t = cashTotals([
      entry({ amount: 12_000 }),
      entry({ amount: 99_000, voidedAt: '2026-11-15T05:01:00.000Z' }),
      entry({ type: 'WITHDRAWAL', amount: 20_000 }),
      entry({ type: 'PAY_IN', amount: 50_000 }),
    ])
    expect(t).toEqual({ expensesTotal: 12_000, withdrawalsTotal: 20_000, payInsTotal: 50_000 })
    // float 1,000 + cash sales 950 − refunds 450 + cash in 500 − expense 120 − withdrawal 200
    expect(expectedCash(100_000, 95_000, 45_000, t)).toBe(168_000)
  })
})

describe('validateCashForm', () => {
  it('cash-accepts a valid expense and converts rupees to paise', () => {
    expect(validateCashForm({ type: 'EXPENSE', category: 'TEA_SNACKS', amountText: '120.50', note: '  ' })).toEqual({
      ok: true,
      amount: 12_050,
      note: undefined,
    })
  })

  it('cash-rejects bad amounts, wrong categories and Other without a note', () => {
    const r = validateCashForm({ type: 'EXPENSE', category: 'BANK_DEPOSIT', amountText: '0', note: '' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['amount', 'category'])
    const other = validateCashForm({ type: 'WITHDRAWAL', category: 'OTHER', amountText: '500', note: '' })
    expect(other.ok ? null : other.errors.note).toBe('Add a note for Other')
    const long = validateCashForm({ type: 'PAY_IN', category: 'OTHER', amountText: '5', note: 'x'.repeat(301) })
    expect(long.ok).toBe(false)
    expect(validateCashForm({ type: 'PAY_IN', category: 'CHANGE_TOP_UP', amountText: 'abc', note: '' }).ok).toBe(false)
  })
})

describe('canVoid', () => {
  const at = Date.parse('2026-11-15T05:00:00.000Z')
  it('cash-staff void only their own entry within 15 minutes; owners any time', () => {
    const e = entry({})
    expect(canVoid(e, { id: 7, role: 'STAFF' }, at + 14 * 60_000)).toBe(true)
    expect(canVoid(e, { id: 7, role: 'STAFF' }, at + 16 * 60_000)).toBe(false)
    expect(canVoid(e, { id: 8, role: 'STAFF' }, at)).toBe(false)
    expect(canVoid(e, { id: 1, role: 'OWNER' }, at + 5 * 3600_000)).toBe(true)
    expect(canVoid(entry({ voidedAt: '2026-11-15T05:01:00.000Z' }), { id: 1, role: 'OWNER' }, at)).toBe(false)
  })
})

describe('canEditEntry', () => {
  it('lets limited roles edit only their own entries, and owners any', () => {
    expect(canEditEntry(entry({}), { id: 7, role: 'STAFF' })).toBe(true)
    expect(canEditEntry(entry({}), { id: 8, role: 'STORE_STAFF' })).toBe(false)
    expect(canEditEntry(entry({}), { id: 8, role: 'OWNER' })).toBe(true)
    expect(canEditEntry(entry({ voidedAt: '2026-11-15T05:10:00.000Z' }), { id: 7, role: 'STAFF' })).toBe(false)
  })
})
