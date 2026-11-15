import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Badge } from './Badge.tsx'
import { Button, buttonClass } from './Button.tsx'
import { roleLabel } from './AppShell.tsx'

describe('Button', () => {
  it('renders a type="button" with its label by default', () => {
    const html = renderToStaticMarkup(<Button>Save</Button>)
    expect(html).toContain('type="button"')
    expect(html).toContain('>Save</button>')
    expect(html).not.toContain('disabled=""')
  })

  it('disables itself and shows the loading label while loading', () => {
    const html = renderToStaticMarkup(
      <Button loading loadingLabel="Logging out…">
        Log out
      </Button>,
    )
    expect(html).toContain('disabled=""')
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('Logging out…')
    expect(html).not.toContain('Log out<')
  })

  it('applies variant and size classes', () => {
    expect(buttonClass('primary', '', 'lg')).toContain('bg-night')
    expect(buttonClass('critical')).toContain('bg-critical-fill')
    expect(buttonClass('secondary', 'mt-3')).toMatch(/ mt-3/)
  })
})

describe('Badge', () => {
  it('renders the label with the tone colours', () => {
    const html = renderToStaticMarkup(<Badge tone="success">Paid</Badge>)
    expect(html).toContain('Paid')
    expect(html).toContain('bg-success-bg')
    expect(html).toContain('text-success')
  })

  it('falls back to the neutral tone', () => {
    expect(renderToStaticMarkup(<Badge>Draft</Badge>)).toContain('text-ink/80')
  })
})

describe('roleLabel', () => {
  it('turns role codes into readable labels', () => {
    expect(roleLabel('STORE_STAFF')).toBe('Store staff')
    expect(roleLabel('OWNER')).toBe('Owner')
  })
})
