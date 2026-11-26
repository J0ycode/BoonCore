import { describe, expect, it } from 'vitest'
import { billedInitials } from './receipt.ts'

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
