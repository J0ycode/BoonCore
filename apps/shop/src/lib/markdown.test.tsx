import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { Markdown, parseInline, parseMarkdown, safeHref } from './markdown.tsx'

const render = (source: string) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <Markdown source={source} />
    </MemoryRouter>,
  )

describe('markdown', () => {
  it('parses headings, lists, quotes and rules', () => {
    const blocks = parseMarkdown('# Title\n\nHello\nworld\n\n- one\n- two\n\n1. first\n\n> note\n\n---')
    expect(blocks.map((b) => b.t)).toEqual(['h', 'p', 'ul', 'ol', 'quote', 'hr'])
    expect(blocks[0]).toMatchObject({ level: 2 })
    expect(blocks[1]).toEqual({ t: 'p', c: [{ t: 'text', v: 'Hello world' }] })
  })

  it('parses bold, italic, code and links', () => {
    expect(parseInline('**a** *b* `c` [d](/p/x)')).toEqual([
      { t: 'strong', c: [{ t: 'text', v: 'a' }] },
      { t: 'text', v: ' ' },
      { t: 'em', c: [{ t: 'text', v: 'b' }] },
      { t: 'text', v: ' ' },
      { t: 'code', v: 'c' },
      { t: 'text', v: ' ' },
      { t: 'link', href: '/p/x', c: [{ t: 'text', v: 'd' }] },
    ])
  })

  it('only allows safe link targets', () => {
    expect(safeHref('/pages/about-us')).toBe('/pages/about-us')
    expect(safeHref('https://boonbaby.in')).toBe('https://boonbaby.in')
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('//evil.test')).toBeNull()
    expect(safeHref('data:text/html,x')).toBeNull()
  })

  it('renders raw HTML as text, never as elements', () => {
    const html = render('Hi <script>alert(1)</script> <img src=x onerror=alert(1)> [x](javascript:alert(1))')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('href="javascript')
    expect(html).toContain('&lt;script&gt;')
  })

  it('renders internal and external links', () => {
    const html = render('[About](/pages/about-us) and [Cashfree](https://www.cashfree.com)')
    expect(html).toContain('href="/pages/about-us"')
    expect(html).toContain('href="https://www.cashfree.com" rel="noopener noreferrer"')
  })
})
