import { describe, expect, it } from 'vitest'
import { lineFromHit } from './bill.ts'
import { createBillStore, type BillDraft, type HeldBill } from './heldBills.ts'

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  }
}

const draft: BillDraft = {
  lines: [
    lineFromHit({
      variantId: 7,
      productName: 'Bib',
      category: 'Feeding',
      label: 'One size',
      sku: 'BIB-1',
      barcode: '890',
      price: 19_900,
      mrp: 19_900,
      imageUrl: null,
      quantity: 3,
    }),
  ],
  discount: null,
  phone: '9000000101',
  customerName: 'Asha',
}

describe('bill store', () => {
  it('keeps the active bill per shop and clears it when empty', () => {
    const storage = memoryStorage()
    const shop1 = createBillStore(storage, 1)
    shop1.saveActive(draft)
    expect(shop1.loadActive()).toEqual(draft)
    expect(createBillStore(storage, 2).loadActive()).toBeNull()
    shop1.saveActive({ ...draft, lines: [] })
    expect(shop1.loadActive()).toBeNull()
  })

  it('persists several held bills and drops corrupt entries', () => {
    const storage = memoryStorage()
    const store = createBillStore(storage, 1)
    const held: HeldBill[] = [
      { id: 'a', heldAt: '2026-11-14T10:00:00.000Z', customerLabel: 'Walk-in', total: 19_900, draft },
      { id: 'b', heldAt: '2026-11-14T10:05:00.000Z', customerLabel: 'Asha', total: 19_900, draft },
    ]
    store.saveHeld(held)
    expect(store.loadHeld().map((h) => h.id)).toEqual(['a', 'b'])
    storage.setItem('boon-pos-held-1', JSON.stringify([{ id: 'x' }, held[0]]))
    expect(store.loadHeld().map((h) => h.id)).toEqual(['a'])
    storage.setItem('boon-pos-held-1', '{not json')
    expect(store.loadHeld()).toEqual([])
  })

  it('never throws when storage is blocked or full', () => {
    const blocked = {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
      removeItem: () => {
        throw new Error('SecurityError')
      },
    }
    const store = createBillStore(blocked, 1)
    expect(store.saveActive(draft)).toBe(false)
    expect(store.loadActive()).toBeNull()
    expect(store.loadHeld()).toEqual([])
    expect(createBillStore(null, 1).saveHeld([])).toBe(true)
  })
})
