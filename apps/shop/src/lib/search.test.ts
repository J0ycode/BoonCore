import { afterEach, describe, expect, it, vi } from 'vitest'
import { productSlugFromHref } from './prefetch.ts'
import { clearRecentSearches, moveActive, recentSearches, rememberSearch } from './search.ts'

describe('moveActive', () => {
  it('moves down through the options and wraps back to the input', () => {
    expect(moveActive(-1, 3, 'ArrowDown')).toBe(0)
    expect(moveActive(1, 3, 'ArrowDown')).toBe(2)
    expect(moveActive(2, 3, 'ArrowDown')).toBe(-1)
  })

  it('moves up from the input to the last option', () => {
    expect(moveActive(-1, 3, 'ArrowUp')).toBe(2)
    expect(moveActive(0, 3, 'ArrowUp')).toBe(-1)
  })

  it('jumps with Home and End, and stays on the input with no options', () => {
    expect(moveActive(1, 4, 'Home')).toBe(0)
    expect(moveActive(1, 4, 'End')).toBe(3)
    expect(moveActive(0, 0, 'ArrowDown')).toBe(-1)
  })
})

describe('recent searches', () => {
  afterEach(() => vi.unstubAllGlobals())

  const memoryStorage = () => {
    const data = new Map<string, string>()
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    }
  }

  it('keeps the newest five, de-duplicated case-insensitively', () => {
    vi.stubGlobal('localStorage', memoryStorage())
    for (const t of ['a1', 'b2', 'c3', 'd4', 'e5', 'f6']) rememberSearch(t)
    expect(rememberSearch('C3')).toEqual(['C3', 'f6', 'e5', 'd4', 'b2'])
    clearRecentSearches()
    expect(recentSearches()).toEqual([])
  })

  it('survives storage that throws or holds junk', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => '{"not":"a list"}',
      setItem: () => {
        throw new Error('QuotaExceeded')
      },
      removeItem: () => {
        throw new Error('denied')
      },
    })
    expect(recentSearches()).toEqual([])
    expect(rememberSearch('swaddle')).toEqual(['swaddle'])
    expect(() => clearRecentSearches()).not.toThrow()
  })
})

describe('productSlugFromHref', () => {
  const origin = 'https://shop.test'
  it('reads same-origin product links only', () => {
    expect(productSlugFromHref('/p/soft-romper', origin)).toBe('soft-romper')
    expect(productSlugFromHref('https://shop.test/p/a%20b', origin)).toBe('a b')
    expect(productSlugFromHref('https://other.test/p/x', origin)).toBeNull()
    expect(productSlugFromHref('/c/clothing', origin)).toBeNull()
  })
})
