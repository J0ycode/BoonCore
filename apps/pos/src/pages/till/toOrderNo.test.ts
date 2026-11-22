import { describe, expect, it } from 'vitest'
import { toOrderNo } from './ReturnPanel.tsx'

describe('toOrderNo', () => {
  it("reads a bare number as this shop's bill", () => {
    expect(toOrderNo('12', 'POSB1')).toBe('POSB1-00012')
    expect(toOrderNo(' 12 ', 'POSB2')).toBe('POSB2-00012')
    expect(toOrderNo('123456', 'POSB1')).toBe('POSB1-123456')
  })

  it('takes the full number in any case, and pads a short one', () => {
    expect(toOrderNo('posb2-00012', 'POSB1')).toBe('POSB2-00012')
    expect(toOrderNo('POSB1-12', 'POSB2')).toBe('POSB1-00012')
    expect(toOrderNo('POSB1-100000', 'POSB1')).toBe('POSB1-100000')
  })

  it('still finds older POS-000123 bills', () => {
    expect(toOrderNo('pos-123', 'POSB1')).toBe('POS-000123')
    expect(toOrderNo('POS-000123', null)).toBe('POS-000123')
  })

  it('leaves a bare number alone when the shop has no prefix', () => {
    expect(toOrderNo('12', null)).toBe('12')
  })
})
