import { describe, expect, it } from 'vitest'
import { filtersFromParams, filtersToParams, initials, relativeTime, targetLink, updateFilters } from './activity.ts'

const origins = { shop: 'https://s', admin: 'https://admin.example', store: 'https://st', pos: 'https://p', ops: 'https://o' }

describe('activity filters', () => {
  it('defaults to today, page 1', () => {
    expect(filtersFromParams(new URLSearchParams())).toEqual({ range: 'today', page: 1 })
  })

  it('round-trips every filter through the URL', () => {
    const f = filtersFromParams(
      new URLSearchParams('range=custom&from=2026-11-01&to=2026-11-15&app=pos&actor=staff:4&category=deletes&severity=SECURITY&kpi=posBills&q=BB-2026&page=3'),
    )
    expect(f).toEqual({
      range: 'custom',
      from: '2026-11-01',
      to: '2026-11-15',
      app: 'pos',
      actor: 'staff:4',
      category: 'deletes',
      severity: 'SECURITY',
      kpi: 'posBills',
      q: 'BB-2026',
      page: 3,
    })
    expect(filtersFromParams(filtersToParams(f))).toEqual(f)
  })

  it('drops malformed values', () => {
    const f = filtersFromParams(new URLSearchParams('range=year&from=yesterday&app=fax&actor=staff:x&severity=low&kpi=nope&page=-2'))
    expect(f).toEqual({ range: 'today', page: 1 })
  })

  it('omits defaults and custom dates outside a custom range', () => {
    expect(filtersToParams({ range: 'today', page: 1 }).toString()).toBe('')
    expect(filtersToParams({ range: '7d', from: '2026-11-01', page: 2 }).toString()).toBe('range=7d&page=2')
    expect(filtersToParams({ range: '7d', page: 2 }, { page: false }).toString()).toBe('range=7d')
  })

  it('resets to page 1 on a filter change and removes cleared filters', () => {
    const f = { range: '30d' as const, app: 'shop' as const, q: 'asha', page: 4 }
    expect(updateFilters(f, { app: undefined })).toEqual({ range: '30d', q: 'asha', page: 1 })
    expect(updateFilters(f, { q: '' })).toEqual({ range: '30d', app: 'shop', page: 1 })
    expect(updateFilters(f, { page: 5 })).toEqual({ ...f, page: 5 })
  })
})

describe('activity display helpers', () => {
  it('links orders and products to the admin app and customers inside ops', () => {
    expect(targetLink({ targetType: 'Order', targetId: 'BB-2026-000123' }, origins)).toEqual({
      internal: false,
      href: 'https://admin.example/orders/BB-2026-000123',
    })
    expect(targetLink({ targetType: 'Product', targetId: '12' }, origins)?.href).toBe('https://admin.example/products/12')
    expect(targetLink({ targetType: 'Customer', targetId: '7' }, undefined)).toEqual({ internal: true, href: '/customers/7' })
    expect(targetLink({ targetType: 'Banner', targetId: '3' }, origins)).toBeNull()
    expect(targetLink({ targetType: 'Order', targetId: null }, origins)).toBeNull()
  })

  it('makes initials and relative times', () => {
    expect(initials('Asha Menon K')).toBe('AK')
    expect(initials(null)).toBe('?')
    const now = Date.parse('2026-11-15T10:00:00Z')
    expect(relativeTime('2026-11-15T09:59:50Z', now)).toBe('just now')
    expect(relativeTime('2026-11-15T09:55:00Z', now)).toBe('5 minutes ago')
    expect(relativeTime('2026-11-13T10:00:00Z', now)).toBe('2 days ago')
  })
})
