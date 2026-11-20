import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AuthPasswordInput, formatAuthDate, formatAuthTime, greetingFor } from './Auth.tsx'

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
})
