import { describe, expect, it } from 'vitest'
import { opsSections, opsTabs } from './Layout.tsx'

const paths = (items: { to: string }[]) => items.map((i) => i.to)

describe('ops menu', () => {
  it('gives developers Dashboard, Staff, Attendance and Reports in the bottom bar', () => {
    const tabs = opsTabs(opsSections(true))
    expect(tabs.map((t) => t.label)).toEqual(['Dashboard', 'Staff', 'Attendance', 'Reports'])
    expect(paths(tabs)).toEqual(['/dashboard', '/roles', '/attendance', '/reports'])
  })

  it('gives owners Customers in place of the developer-only Staff page, and no security alerts', () => {
    const sections = opsSections(false)
    expect(paths(opsTabs(sections))).toEqual(['/dashboard', '/', '/attendance', '/reports'])
    const all = paths(sections.flatMap((s) => s.items))
    expect(all).not.toContain('/roles')
    expect(all).not.toContain('/dashboard?severity=SECURITY')
  })

  it('wires waiting-work badges to the badge endpoint keys', () => {
    const items = opsSections(true).flatMap((s) => s.items)
    const keys = Object.fromEntries(items.filter((i) => i.badgeKey).map((i) => [i.to, i.badgeKey]))
    expect(keys).toMatchObject({ '/dashboard': 'notifications', '/attendance': 'attendance', '/dashboard?severity=SECURITY': 'security' })
  })
})
