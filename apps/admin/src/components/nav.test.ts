import { describe, expect, it } from 'vitest'
import type { StaffUser } from '../lib/api.ts'
import { adminSections, adminTabs } from './Layout.tsx'

const user = (role: StaffUser['role']): StaffUser => ({ id: 1, name: 'Test', username: 'test', role, canSendOtp: true, allowedLocationIds: null })
const paths = (items: { to: string }[]) => items.map((i) => i.to)

describe('website admin menu', () => {
  it('gives owners Orders, Products, From store and Content in the bottom bar', () => {
    const tabs = adminTabs(adminSections(user('OWNER')))
    expect(paths(tabs)).toEqual(['/orders', '/products', '/products?tab=from-store', '/content/banners'])
    expect(tabs[3].label).toBe('Content')
  })

  it('wires waiting-work badges to the badge endpoint keys', () => {
    const items = adminSections(user('DEVELOPER')).flatMap((s) => s.items)
    const keys = Object.fromEntries(items.filter((i) => i.badgeKey).map((i) => [i.to, i.badgeKey]))
    expect(keys).toEqual({ '/orders': 'orders', '/refunds': 'refunds', '/products?tab=from-store': 'fromStore', '/website-categories': 'webCategories', '/otp-requests': 'otp' })
  })

  it('shows store staff only what their role may open', () => {
    const items = paths(adminSections(user('STORE_STAFF')).flatMap((s) => s.items))
    expect(items).not.toContain('/orders')
    // Refunds and back-in-stock contacts are owner/developer only.
    expect(items).not.toContain('/refunds')
    expect(items).not.toContain('/back-in-stock')
    expect(items).toContain('/products')
  })
})
