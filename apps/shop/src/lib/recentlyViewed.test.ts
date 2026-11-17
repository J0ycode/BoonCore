import { afterEach, describe, expect, it, vi } from 'vitest'
import { recentlyViewed, rememberViewed, type ViewedProduct } from './recentlyViewed.ts'

const item = (id: number): ViewedProduct => ({
  id,
  slug: `p-${id}`,
  name: `Product ${id}`,
  price: 10_000,
  mrp: 12_000,
  gender: 'UNISEX',
  image: null,
  inStock: true,
  discountPercent: 17,
})

describe('recently viewed', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('keeps the newest eight without duplicates', () => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) })
    for (let i = 1; i <= 9; i++) rememberViewed(item(i))
    const list = rememberViewed(item(5))
    expect(list.map((p) => p.id)).toEqual([5, 9, 8, 7, 6, 4, 3, 2])
    expect(recentlyViewed()).toHaveLength(8)
  })

  it('survives storage that throws or holds junk', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => '[{"id":"x"},null,3]',
      setItem: () => {
        throw new Error('QuotaExceeded')
      },
    })
    expect(recentlyViewed()).toEqual([])
    expect(rememberViewed(item(1)).map((p) => p.id)).toEqual([1])
  })
})
