import { describe, expect, it } from 'vitest'
import { billedInitials, billedLabel, receiptClock } from './receipt.ts'

describe('billedInitials', () => {
  it('joins the first two letters of the biller and the assistant, uppercased', () => {
    expect(billedInitials('Anitha', 'Rahul')).toBe('ANRA')
    expect(billedInitials('anitha k', 'rahul m')).toBe('ANRA')
  })

  it('shows only the biller when nobody assisted', () => {
    expect(billedInitials('Anitha', null)).toBe('AN')
    expect(billedInitials('Anitha', '')).toBe('AN')
  })

  it('uses the first name only, skipping spaces and punctuation', () => {
    expect(billedInitials('  Mary-Ann Joseph', "O'Neil")).toBe('MAON')
    expect(billedInitials('. Sree', 'R.')).toBe('SRR')
  })

  it('uses the single letter of a one-letter first name', () => {
    expect(billedInitials('K. Anitha', 'J')).toBe('KJ')
  })
})

describe('receiptClock', () => {
  it('shows the IST time on a 24-hour clock', () => {
    expect(receiptClock('2026-11-26T09:02:00.000Z')).toBe('14:32')
    expect(receiptClock('2026-11-25T18:35:00.000Z')).toBe('00:05')
  })
})

describe('billedLabel', () => {
  const bill = { cashierName: 'Anitha', assistedByName: 'Rahul', cashierCode: '03', assistedByCode: '07' }

  it('joins the biller and assistant staff codes', () => {
    expect(billedLabel(bill)).toBe('0307')
  })

  it('shows only the biller code when nobody assisted', () => {
    expect(billedLabel({ ...bill, assistedByName: null, assistedByCode: null })).toBe('03')
  })

  it('falls back to name initials for anyone without a code', () => {
    expect(billedLabel({ ...bill, cashierCode: null })).toBe('AN07')
    expect(billedLabel({ cashierName: 'Anitha', assistedByName: 'Rahul' })).toBe('ANRA')
  })
})
