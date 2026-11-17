import { describe, expect, it } from 'vitest'
import { formatPrice } from './api.ts'
import { apiParams } from './listing.ts'

describe('apiParams', () => {
  it('maps category route and filters to the API query, dropping unknown keys', () => {
    const url = new URLSearchParams('age=M0_3,M3_6&gender=GIRL&price=500-999&sort=price-asc&page=2&inStock=1&junk=1')
    expect(Object.fromEntries(apiParams('category', 'baby-clothing', url))).toEqual({
      category: 'baby-clothing',
      age: 'M0_3,M3_6',
      gender: 'GIRL',
      price: '500-999',
      sort: 'price-asc',
      page: '2',
      inStock: '1',
    })
  })

  it('uses the route slug for collections and q for search', () => {
    expect(Object.fromEntries(apiParams('collection', 'sale', new URLSearchParams('price=2000')))).toEqual({
      collection: 'sale',
      price: '2000',
    })
    expect(Object.fromEntries(apiParams('search', undefined, new URLSearchParams('q=romper')))).toEqual({ q: 'romper' })
  })
})

describe('formatPrice', () => {
  it('formats paise as rupees with Indian grouping', () => {
    expect(formatPrice(123456700)).toBe('₹12,34,567')
  })
})
