import { describe, expect, it } from 'vitest'
import { allPicked, applyScan, type PickItem } from './onlineOrders.ts'

const item = (id: number, sku: string, barcode: string | null, qty: number): PickItem => ({
  id,
  productName: 'Romper',
  variantLabel: '0-3M',
  sku,
  qty,
  barcode,
  image: null,
  locations: [],
})

describe('applyScan', () => {
  const items = [item(1, 'BB-A', '8901', 2), item(2, 'BB-B', null, 1)]

  it('ticks one unit per scan by barcode or SKU, case-insensitively', () => {
    let picked: Record<number, number> = {}
    picked = applyScan(items, picked, '8901')!.picked
    picked = applyScan(items, picked, ' 8901 ')!.picked
    picked = applyScan(items, picked, 'bb-b')!.picked
    expect(picked).toEqual({ 1: 2, 2: 1 })
    expect(allPicked(items, picked)).toBe(true)
  })

  it('reports an extra scan of a full line and an unknown code', () => {
    expect(applyScan(items, { 1: 2 }, '8901')).toMatchObject({ matched: true, item: null })
    expect(applyScan(items, {}, 'nope')).toMatchObject({ matched: false, item: null })
    expect(applyScan(items, {}, '   ')).toBeNull()
    expect(allPicked(items, { 1: 1, 2: 1 })).toBe(false)
  })
})
