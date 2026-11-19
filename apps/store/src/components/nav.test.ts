import { describe, expect, it } from 'vitest'
import { storeSections, storeTabs } from './Layout.tsx'

const paths = (items: { to: string }[]) => items.map((i) => i.to)

describe('store menu', () => {
  it('gives owners Products, Stock, Transfers and Bills in the bottom bar', () => {
    const sections = storeSections({ canManage: true, canPurchase: true })
    expect(paths(storeTabs(sections))).toEqual(['/products', '/', '/transfers', '/purchase-bills'])
  })

  it('keeps the send-back form and return requests under Transfers, not Notifications', () => {
    const sections = storeSections({ canManage: true, canPurchase: false })
    const transfers = sections.find((s) => s.id === 'transfers')
    expect(paths(transfers?.items ?? [])).toEqual(['/transfers', '/transfers?tab=returns', '/transfers/return-request'])
    expect(paths(storeTabs(sections))).toEqual(['/products', '/', '/transfers', '/notifications'])
  })

  it('shows read-only staff only the stock pages and attendance', () => {
    const sections = storeSections({ canManage: false, canPurchase: false })
    expect(paths(sections.flatMap((s) => s.items))).toEqual(['/', '/low-stock', '/attendance'])
    // Shop STAFF never pack website orders.
    expect(paths(sections.flatMap((s) => s.items))).not.toContain('/online-orders')
    expect(paths(storeTabs(sections))).toEqual(['/', '/low-stock', '/attendance'])
  })

  it('offers Add products from a bill next to Purchase bills, to owners only', () => {
    const more = (canPurchase: boolean) => paths(storeSections({ canManage: true, canPurchase }).find((s) => s.id === 'more')?.items ?? [])
    expect(more(true)).toEqual(expect.arrayContaining(['/purchase-bills', '/products/add']))
    expect(more(true).indexOf('/products/add')).toBe(more(true).indexOf('/purchase-bills') + 1)
    expect(more(false)).not.toContain('/products/add')
  })

  it('wires waiting-work badges to the badge endpoint keys', () => {
    const items = storeSections({ canManage: true, canPurchase: true }).flatMap((s) => s.items)
    const keys = Object.fromEntries(items.filter((i) => i.badgeKey).map((i) => [i.to, i.badgeKey]))
    expect(keys).toEqual({
      '/transfers': 'transfers',
      '/transfers?tab=returns': 'returnRequests',
      '/online-orders': 'toPack',
      '/notifications': 'notifications',
      '/purchase-bills': 'purchaseBills',
      '/attendance': 'attendance',
    })
  })
})
