import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { MenuLogoButton, MobileDrawer } from './Layout.tsx'

const categories = [{ id: 1, name: 'Clothing', slug: 'clothing', children: [{ id: 2, name: 'Rompers', slug: 'rompers' }] }]

const render = () =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <MobileDrawer categories={categories} onClose={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  )

describe('MobileDrawer', () => {
  it('opens as a modal dialog that hides above the desktop breakpoint', () => {
    const html = render()
    expect(html).toMatch(/<div id="site-menu" class="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">/)
  })

  it('can be closed from the overlay and from a close button', () => {
    expect(render().match(/<button type="button" aria-label="Close menu"/g)).toHaveLength(2)
  })

  it('lists every category, collapsed until tapped', () => {
    const html = render()
    expect(html).toContain('Clothing')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('href="/c/rompers"')
  })
})

describe('MenuLogoButton', () => {
  const html = (open: boolean) => renderToStaticMarkup(<MenuLogoButton open={open} onOpen={() => {}} />)

  it('is a 44px phone-only button that opens the menu and names its state', () => {
    expect(html(false)).toMatch(/<button type="button" aria-label="Open menu" aria-expanded="false" aria-controls="site-menu" class="[^"]* h-11 min-w-11 [^"]* md:hidden /)
    expect(html(true)).toContain('aria-expanded="true"')
  })

  it('shows the brand mark as decoration, so the button keeps its own name', () => {
    expect(html(false)).toContain('<img src="/brand/icon.png" alt=""')
  })
})

describe('MobileDrawer brand', () => {
  it('shows the full logo with our name and a Home link at the top', () => {
    const page = render()
    expect(page).toContain('<img src="/brand/logo-full.png" alt="Boon Baby"')
    expect(page).toMatch(/href="\/"[^>]*>Home<\/a>[^]*Shop by category/)
  })
})
