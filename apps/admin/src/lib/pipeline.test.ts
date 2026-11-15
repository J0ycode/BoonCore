import { describe, expect, it } from 'vitest'
import { discountPercent, PRODUCT_TABS, reserveLabel, storeSystemUrl, tabFilter, tabFromParam } from './pipeline.ts'

describe('product tabs', () => {
  it('opens From store when transfers wait, else Live, and honours a known tab', () => {
    expect(tabFromParam(null, 2)).toBe('from-store')
    expect(tabFromParam(null, 0)).toBe('live')
    expect(tabFromParam('bogus', 0)).toBe('live')
    expect(tabFromParam('archived', 5)).toBe('archived')
  })

  it('maps each tab to its list filter and count', () => {
    expect(tabFilter('live')).toEqual({ active: true, websiteStatus: 'LIVE' })
    expect(tabFilter('drafts')).toEqual({ active: true, websiteStatus: 'DRAFT' })
    expect(tabFilter('not-listed')).toEqual({ active: true, websiteStatus: 'NOT_LISTED' })
    expect(tabFilter('archived')).toEqual({ active: false })
    expect(PRODUCT_TABS.map((t) => t.count)).toEqual(['pending', 'live', 'draft', 'notListed', 'archived'])
  })
})

describe('size details', () => {
  it('rounds the discount and shows none when price is at MRP', () => {
    expect(discountPercent(40_000, 50_000)).toBe(20)
    expect(discountPercent(33_300, 50_000)).toBe(33)
    expect(discountPercent(50_000, 50_000)).toBe(0)
  })

  it('labels the reserve, including not applicable', () => {
    expect(reserveLabel(2)).toBe('2 kept back for shops')
    expect(reserveLabel(0)).toBe('Not applicable (full stock online)')
  })

  it('names the draft tab To be processed', () => {
    expect(PRODUCT_TABS.find((t) => t.id === 'drafts')?.label).toBe('To be processed')
  })
})

describe('storeSystemUrl', () => {
  it('maps the admin domain and dev port to the store system', () => {
    expect(storeSystemUrl('/products/3', { protocol: 'https:', hostname: 'admin.boonbaby.in', port: '' })).toBe('https://store.boonbaby.in/products/3')
    expect(storeSystemUrl('/products/3', { protocol: 'http:', hostname: 'localhost', port: '5174' })).toBe('http://localhost:5175/products/3')
  })
})
