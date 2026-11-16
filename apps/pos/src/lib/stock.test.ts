import { describe, expect, it } from 'vitest'
import { clampQty, nextPickStep, receivePlan, sendPlan, stockTab, suggestedQty, unreadBadge } from './stock.ts'

describe('stock helpers', () => {
  it('clamps typed quantities', () => {
    expect(clampQty('3', 5)).toBe(3)
    expect(clampQty('9', 5)).toBe(5)
    expect(clampQty('-1', 5)).toBe(0)
    expect(clampQty('abc', 5)).toBe(0)
    expect(clampQty(2.7, 5)).toBe(2)
  })

  it('builds a receive plan: unedited lines arrive in full, shortages counted', () => {
    const items = [{ id: 1, qty: 4 }, { id: 2, qty: 2 }]
    expect(receivePlan(items, {})).toEqual({ lines: [{ itemId: 1, receivedQty: 4 }, { itemId: 2, receivedQty: 2 }], short: 0 })
    expect(receivePlan(items, { 1: 3, 2: 9 })).toEqual({ lines: [{ itemId: 1, receivedQty: 3 }, { itemId: 2, receivedQty: 2 }], short: 1 })
  })

  it('defaults a return to what is on hand and never more than requested', () => {
    const lines = [{ id: 1, qty: 6 }, { id: 2, qty: 2 }]
    expect(sendPlan(lines, {}, { 1: 4 })).toEqual({ lines: [{ lineId: 1, qty: 4 }, { lineId: 2, qty: 2 }], total: 6 })
    expect(sendPlan(lines, { 2: 0, 1: 10 })).toEqual({ lines: [{ lineId: 1, qty: 6 }, { lineId: 2, qty: 0 }], total: 6 })
  })

  it('suggests a refill quantity for low stock', () => {
    expect(suggestedQty({ quantity: 1, lowStockThreshold: 3 })).toBe(5)
    expect(suggestedQty({ quantity: 9, lowStockThreshold: 3 })).toBe(1)
  })

  it('walks the pick steps and reads tabs safely', () => {
    expect(nextPickStep({ pickedAt: null, handedOverAt: null })).toBe('picked')
    expect(nextPickStep({ pickedAt: 'x', handedOverAt: null })).toBe('handed-over')
    expect(nextPickStep({ pickedAt: 'x', handedOverAt: 'y' })).toBeNull()
    expect(stockTab('picks')).toBe('picks')
    expect(stockTab('nope')).toBe('stock')
    expect(stockTab(null)).toBe('stock')
    expect(unreadBadge(0)).toBeNull()
    expect(unreadBadge(12)).toBe('9+')
  })
})
