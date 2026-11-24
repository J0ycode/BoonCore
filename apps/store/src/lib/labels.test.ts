import { describe, expect, it } from 'vitest'
import { expandQuantities, labelsPerSheet, layoutProblem, paginate, slotPosition, timeLeft, wrapText, type LabelLayout } from './labels.ts'

/** The API defaults (65-up A4). */
const layout: LabelLayout = {
  columns: 5, rows: 13, labelWidth: 38.1, labelHeight: 21.2, marginTop: 10.7, marginLeft: 4.65, columnGap: 2.5, rowGap: 0,
  padding: 1, dpi: 203, barHeight: 7, inkSpread: 0, brandFontPt: 6, digitsFontPt: 5.5, nameFontPt: 5, mrpFontPt: 6.5, skuFontPt: 5.5, showSku: false,
  showBrand: true, showBarcode: true, showDigits: true, showName: true, showMrp: true, showTaxNote: false, lineOrder: ['brand', 'sku', 'barcode', 'name', 'mrp'],
}

describe('65-up sheet positions', () => {
  it('has 65 slots that fit inside A4', () => {
    expect(labelsPerSheet(layout)).toBe(65)
    expect(layoutProblem(layout)).toBeNull()
    expect(layoutProblem({ ...layout, columns: 6 })).toMatch(/columns/)
    expect(layoutProblem({ ...layout, rows: 14 })).toMatch(/rows/)
  })

  it('places slots left to right, then down', () => {
    expect(slotPosition(layout, 0)).toEqual({ x: 4.65, y: 10.7 })
    expect(slotPosition(layout, 1).x).toBeCloseTo(4.65 + 40.6)
    expect(slotPosition(layout, 4).x).toBeCloseTo(4.65 + 4 * 40.6)
    expect(slotPosition(layout, 5)).toEqual({ x: 4.65, y: 10.7 + 21.2 })
    const last = slotPosition(layout, 64)
    expect(last.x + layout.labelWidth).toBeCloseTo(205.15)
    expect(last.y + layout.labelHeight).toBeCloseTo(286.3)
  })
})

describe('paginate', () => {
  const items = (n: number) => Array.from({ length: n }, (_, i) => i)

  it('fills one sheet from slot 0', () => {
    const pages = paginate(layout, items(65), 0)
    expect(pages).toHaveLength(1)
    expect(pages[0].map((p) => p.slot)).toEqual(items(65))
  })

  it('skips used labels on the first sheet only', () => {
    const pages = paginate(layout, items(70), 10)
    expect(pages).toHaveLength(2)
    expect(pages[0][0]).toMatchObject({ slot: 10, item: 0, ...slotPosition(layout, 10) })
    expect(pages[0]).toHaveLength(55)
    expect(pages[1][0]).toMatchObject({ slot: 0, item: 55 })
    expect(pages[1]).toHaveLength(15)
  })

  it('runs over several sheets and clamps a silly skip', () => {
    expect(paginate(layout, items(131), 0).map((p) => p.length)).toEqual([65, 65, 1])
    expect(paginate(layout, items(2), 500)[0].map((p) => p.slot)).toEqual([64])
    expect(paginate(layout, items(1), -3)[0][0].slot).toBe(0)
    expect(paginate(layout, [], 0)).toEqual([])
  })

  it('repeats each size by its quantity', () => {
    expect(expandQuantities([{ id: 'a', quantity: 2 }, { id: 'b', quantity: 0 }, { id: 'c', quantity: 1 }]).map((x) => x.id)).toEqual(['a', 'a', 'c'])
  })
})

describe('wrapText', () => {
  it('keeps short names on one line', () => {
    expect(wrapText('Muslin Wrap - 0-3 M', 30, 2)).toEqual(['Muslin Wrap - 0-3 M'])
  })

  it('wraps to two lines and adds an ellipsis when cut', () => {
    expect(wrapText('Organic Cotton Jabla Set With Matching Cap - 0-3 M', 20, 2)).toEqual(['Organic Cotton Jabla', 'Set With Matching…'])
  })

  it('shortens a single very long word', () => {
    expect(wrapText('Supercalifragilistic', 10, 2)).toEqual(['Supercali…'])
  })
})

describe('timeLeft', () => {
  const now = Date.parse('2026-11-24T10:00:00Z')
  it('shows hours and minutes until expiry, never below zero', () => {
    expect(timeLeft('2026-11-26T09:55:00Z', now)).toBe('47 h 55 min left')
    expect(timeLeft('2026-11-24T10:20:30Z', now)).toBe('20 min left')
    expect(timeLeft('2026-11-24T09:00:00Z', now)).toBe('0 min left')
  })
})
