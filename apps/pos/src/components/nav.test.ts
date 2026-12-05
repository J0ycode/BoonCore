import { describe, expect, it } from 'vitest'
import { nav, tabs } from './Layout.tsx'

describe('POS menu', () => {
  it('is one menu for every page, the till included (desktop sidebar, tablet rail and phone drawer share it)', () => {
    expect(nav.map((item) => item.to)).toEqual(['/', '/stock', '/sales', '/attendance', '/day', '/stock-verification', '/damaged', '/customers', '/notifications'])
  })

  it('puts Till, Stock, Sales and Attendance in the phone bottom bar', () => {
    expect(tabs.map((item) => item.label)).toEqual(['Till', 'Stock', 'Sales', 'Attendance'])
  })

  it('wires waiting-work badges to the badge endpoint keys', () => {
    const keys = Object.fromEntries(nav.filter((i) => i.badgeKey).map((i) => [i.to, i.badgeKey]))
    expect(keys).toEqual({ '/stock': 'stock', '/attendance': 'attendance', '/notifications': 'notifications' })
    expect(nav.find((i) => i.to === '/attendance')?.badgeDot).toBe(true)
  })
})
