import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { MobileDrawer } from './Layout.tsx'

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
    expect(html).toMatch(/<div class="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">/)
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
