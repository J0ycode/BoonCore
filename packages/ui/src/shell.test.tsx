import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { AppShell } from './AppShell.tsx'
import { ResponsiveTable } from './DataTable.tsx'
import { activeNavItem, badgeLabel, formatBadge, moreCount, shellTitle, type ShellNavItem, type ShellNavSection } from './nav.ts'
import { PageHeader } from './PageHeader.tsx'
import { Toolbar } from './Toolbar.tsx'
import { ViewportProvider } from './viewport.ts'

const at = (width: number, node: React.ReactNode, path = '/') =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <ViewportProvider width={width}>{node}</ViewportProvider>
    </MemoryRouter>,
  )

describe('badges', () => {
  it('hides 0, shows 1–9 and caps at 9+', () => {
    expect(formatBadge(0)).toBeNull()
    expect(formatBadge(undefined)).toBeNull()
    expect(formatBadge(1)).toBe('1')
    expect(formatBadge(9)).toBe('9')
    expect(formatBadge(10)).toBe('9+')
    expect(formatBadge(250)).toBe('9+')
  })

  it('names the count in the link label', () => {
    const item: ShellNavItem = { to: '/transfers', label: 'Transfers', icon: 'transfer', badgeKey: 'transfers' }
    expect(badgeLabel(item, { transfers: 3 })).toBe('Transfers, 3 to check')
    expect(badgeLabel(item, { transfers: 0 })).toBe('Transfers')
  })

  it('sums only the badged items that are not tabs into More, once per key, ignoring dots', () => {
    const sections: ShellNavSection[] = [
      { id: 'a', items: [
        { to: '/transfers', label: 'Transfers', icon: 'transfer', badgeKey: 'transfers' },
        { to: '/notifications', label: 'Notifications', icon: 'bell', badgeKey: 'notifications' },
        { to: '/bills', label: 'Bills', icon: 'receipt', badgeKey: 'bills' },
        { to: '/attendance', label: 'Attendance', icon: 'check', badgeKey: 'attendance', badgeDot: true },
      ] },
      { id: 'b', items: [{ to: '/transfers/returns', label: 'Return requests', icon: 'transfer', badgeKey: 'notifications' }] },
    ]
    const tabs = [sections[0].items[0]]
    expect(moreCount(sections, tabs, { transfers: 5, notifications: 2, bills: 4, attendance: 1 })).toBe(6)
  })
})

describe('active nav item', () => {
  const items: ShellNavItem[] = [
    { to: '/', label: 'Home', icon: 'home', end: true },
    { to: '/products', label: 'Products', icon: 'products' },
    { to: '/products?tab=from-store', label: 'From store', icon: 'inventory' },
    { to: '/reports', label: 'Reports', icon: 'reports', end: true },
    { to: '/reports/cash', label: 'Cash', icon: 'till' },
  ]
  it('picks the most specific match, query included', () => {
    expect(activeNavItem(items, '/products', '?tab=from-store')?.label).toBe('From store')
    expect(activeNavItem(items, '/products', '?tab=live')?.label).toBe('Products')
    expect(activeNavItem(items, '/products/42', '')?.label).toBe('Products')
    expect(activeNavItem(items, '/reports/cash', '')?.label).toBe('Cash')
    expect(activeNavItem(items, '/', '')?.label).toBe('Home')
    expect(activeNavItem(items, '/nowhere', '')).toBeUndefined()
  })
  it('offers a back link on pages below a nav item', () => {
    expect(shellTitle(items, '/products/42')).toEqual({ title: 'Products', backTo: '/products' })
    expect(shellTitle(items, '/products')).toEqual({ title: 'Products', backTo: undefined })
  })
})

type Row = { id: string; name: string; total: number }
const rows: Row[] = [{ id: 'a', name: 'Rattle', total: 499 }, { id: 'b', name: 'Bib', total: 199 }]
const table = (props: Partial<React.ComponentProps<typeof ResponsiveTable<Row>>> = {}) => (
  <ResponsiveTable<Row>
    label="Products"
    rows={rows}
    rowKey={(r) => r.id}
    columns={[
      { id: 'name', header: 'Name', cell: (r) => r.name },
      { id: 'total', header: 'Total', cell: (r) => `₹${r.total}`, numeric: true },
    ]}
    card={{ primary: (r) => r.name, trailing: (r) => `₹${r.total}` }}
    rowHref={(r) => `/products/${r.id}`}
    empty="No products"
    {...props}
  />
)

describe('ResponsiveTable', () => {
  it('renders a table with right-aligned numbers on wide screens', () => {
    const html = at(1280, table())
    expect(html).toContain('<table')
    expect(html).toMatch(/<th scope="col" class="[^"]*text-right tabular-nums/)
    expect(html).toContain('href="/products/a"')
  })
  it('renders stacked cards under 640px, with no table', () => {
    const html = at(360, table())
    expect(html).not.toContain('<table')
    expect(html).toContain('data-layout="cards"')
    expect(html).toContain('Rattle')
    expect(html).toContain('href="/products/b"')
  })
  it('shows skeletons while loading, the empty message and the error state', () => {
    expect(at(360, table({ rows: undefined, loading: true }))).toContain('aria-busy="true"')
    expect(at(1280, table({ rows: undefined, loading: true }))).not.toContain('Rattle')
    expect(at(360, table({ rows: [] }))).toContain('No products')
    expect(at(1280, table({ rows: [] }))).toContain('No products')
    expect(at(1280, table({ rows: undefined, error: true, onRetry: () => {} }))).toContain('Try again')
  })
})

describe('Toolbar', () => {
  const filters = <select aria-label="Status"><option>All</option></select>
  it('puts filters behind a button with the applied count on phones', () => {
    const html = at(360, <Toolbar search="" onSearch={() => {}} filters={filters} activeFilters={2} onClearFilters={() => {}} />)
    expect(html).toContain('aria-label="Filters, 2 applied"')
    expect(html).toMatch(/data-testid="filter-count"[^>]*>2</)
    expect(html).not.toContain('aria-label="Status"')
  })
  it('hides the count at 0 and shows filters inline on wide screens', () => {
    expect(at(360, <Toolbar filters={filters} activeFilters={0} />)).not.toContain('filter-count')
    const wide = at(1280, <Toolbar filters={filters} activeFilters={1} onClearFilters={() => {}} />)
    expect(wide).toContain('aria-label="Status"')
    expect(wide).toContain('Clear filters')
  })
})

describe('PageHeader', () => {
  const actions = [{ label: 'Export CSV', onSelect: () => {} }, { label: 'Print', onSelect: () => {} }]
  it('folds secondary actions into a menu on phones', () => {
    const html = at(360, <PageHeader title="Orders" primaryAction={<button type="button">New order</button>} actions={actions} />)
    expect(html).toContain('aria-label="More actions"')
    expect(html).toMatch(/<ul[^>]*hidden=""[^>]*>.*Export CSV/)
    expect(html).toContain('New order')
  })
  it('shows them as buttons on wide screens', () => {
    const html = at(1280, <PageHeader title="Orders" actions={actions} />)
    expect(html).not.toContain('More actions')
    expect(html).toMatch(/<button[^>]*>Export CSV<\/button>/)
  })
})

describe('AppShell', () => {
  const sections: ShellNavSection[] = [{ id: 'main', items: [
    { to: '/transfers', label: 'Transfers', icon: 'transfer', badgeKey: 'transfers' },
    { to: '/products', label: 'Products', icon: 'products' },
    { to: '/notifications', label: 'Notifications', icon: 'bell', badgeKey: 'notifications' },
  ] }]
  const html = at(
    360,
    <AppShell appName="Store" navLabel="Store" sections={sections} tabs={sections[0].items.slice(0, 2)} badges={{ transfers: 3, notifications: 12 }} user={{ name: 'Asha K', role: 'Owner' }} onLogout={() => {}} loggingOut={false}>
      <p>Body</p>
    </AppShell>,
    '/transfers/7',
  )
  it('renders the bottom bar with badges and a More tab summing the rest', () => {
    expect(html).toContain('aria-label="Transfers, 3 to check"')
    expect(html).toContain('aria-label="More, 12 to check"')
    expect(html).toContain('>9+<')
  })
  it('titles the phone bar from the nav and links back from a detail page', () => {
    expect(html).toContain('aria-label="Back to Transfers"')
    expect(html).toContain('aria-current="page"')
  })
  it('keeps the menu button next to Back on a detail page, so the drawer is always one tap away', () => {
    expect(html).toMatch(/aria-label="Back to Transfers"[^]*?<button type="button" aria-label="Open menu"/)
  })
  it('renders the phone drawer closed and hidden even where <dialog> is not supported', () => {
    expect(html).toMatch(/<dialog id="[^"]+" data-scroll-lock="" aria-label="Store" class="[^"]*\[&amp;:not\(\[open\]\)\]:hidden/)
    expect(html).not.toMatch(/<dialog[^>]* open=""/)
  })
  it('makes the phone brand mark the menu button, tied to the drawer and 44px tall', () => {
    const button = html.match(/<button type="button" aria-label="Open menu" aria-expanded="false" aria-controls="([^"]+)" class="([^"]*)"><img src="\/brand\/icon.png" alt=""/)
    expect(button).not.toBeNull()
    expect(html).toContain(`<dialog id="${button![1]}"`)
    expect(button![2]).toMatch(/ h-11 min-w-11 .* md:hidden$/)
  })
  it('shows the large brand lockup with our name in the drawer header', () => {
    const drawer = html.slice(html.indexOf('<dialog'), html.indexOf('</dialog>'))
    expect(drawer).toMatch(/<img src="\/brand\/logo-dark.png" alt="Boon Baby" width="600" height="180" class="shrink-0 h-12 w-auto dark:hidden"/)
    expect(drawer).toContain('<img src="/brand/logo-full.png" alt="Boon Baby" width="600" height="180" class="shrink-0 h-12 w-auto hidden dark:block"')
  })
})
