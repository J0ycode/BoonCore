import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AuthLayout } from './AppShell.tsx'
import { AuthPasswordInput, AuthSubmit, formatAuthDate, formatAuthTime, greetingFor } from './Auth.tsx'
import { buttonClass } from './Button.tsx'

describe('sign-in clock (IST)', () => {
  it('greets by the shop clock, not the device clock', () => {
    expect(greetingFor(new Date('2026-11-20T03:00:00Z'))).toBe('Good Morning') // 08:30 IST
    expect(greetingFor(new Date('2026-11-20T06:30:00Z'))).toBe('Good Afternoon') // 12:00 IST
    expect(greetingFor(new Date('2026-11-20T11:29:00Z'))).toBe('Good Afternoon') // 16:59 IST
    expect(greetingFor(new Date('2026-11-20T11:30:00Z'))).toBe('Good Evening') // 17:00 IST
    expect(greetingFor(new Date('2026-11-20T18:29:00Z'))).toBe('Good Evening') // 23:59 IST
  })

  it('formats the date and time like "Friday, 20 Nov 2026" and "11:32 AM"', () => {
    const now = new Date('2026-11-20T06:02:00Z') // 11:32 IST
    expect(formatAuthDate(now)).toBe('Friday, 20 Nov 2026')
    expect(formatAuthTime(now)).toBe('11:32 AM')
  })
})

describe('AuthPasswordInput', () => {
  it('starts hidden with a labelled, unpressed show toggle', () => {
    const html = renderToStaticMarkup(<AuthPasswordInput id="password" />)
    expect(html).toContain('type="password"')
    expect(html).toContain('aria-label="Show password"')
    expect(html).toContain('aria-pressed="false"')
  })

  it('is never offered to the browser to save: autocomplete off or new-password, never current-password', () => {
    const html = renderToStaticMarkup(<AuthPasswordInput id="password" />)
    expect(html).toMatch(/autoComplete="(off|new-password)"|autocomplete="(off|new-password)"/)
    expect(html).not.toContain('current-password')
  })
})

describe('AuthLayout', () => {
  it('does not force a theme, so the one set on <html> from the saved choice applies', () => {
    const html = renderToStaticMarkup(<AuthLayout appName="Store" title="Sign in">form</AuthLayout>)
    expect(html).not.toContain('data-theme')
    expect(html).toContain('class="staff-auth ')
  })

  it('shows the dark-ink logo in light and the white logo in dark', () => {
    const html = renderToStaticMarkup(<AuthLayout appName="Store" title="Sign in">form</AuthLayout>)
    expect(html).toMatch(/src="\/brand\/logo-dark\.png"[^>]*class="[^"]*dark:hidden/)
    expect(html).toMatch(/src="\/brand\/logo-full\.png"[^>]*class="hidden [^"]*dark:block/)
  })
})

describe('AuthSubmit', () => {
  it('uses the dashboard primary button', () => {
    const html = renderToStaticMarkup(<AuthSubmit>Sign in</AuthSubmit>)
    expect(html).toContain(buttonClass('primary', 'w-full font-semibold ', 'lg'))
    expect(html).toContain('type="submit"')
  })
})
