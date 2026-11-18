/// <reference types="vite/client" />
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppShell } from './AppShell.tsx'
import { THEME_KEY, currentTheme, readTheme, setTheme } from './theme.ts'
import adminHtml from '../../../apps/admin/index.html?raw'
import opsHtml from '../../../apps/ops/index.html?raw'
import posHtml from '../../../apps/pos/index.html?raw'
import storeHtml from '../../../apps/store/index.html?raw'

/** A minimal page: <html> attributes, storage and the device colour-scheme query, without a DOM library. */
function fakePage({ prefersDark = false, blockedStorage = false, saved }: { prefersDark?: boolean; blockedStorage?: boolean; saved?: string } = {}) {
  const attrs = new Map<string, string>()
  const store = new Map<string, string>(saved ? [[THEME_KEY, saved]] : [])
  const listeners: (() => void)[] = []
  const query = {
    matches: prefersDark,
    addEventListener: (_type: string, fn: () => void) => listeners.push(fn),
  }
  const blocked = () => {
    throw new Error('SecurityError')
  }
  vi.stubGlobal('document', {
    documentElement: {
      getAttribute: (name: string) => attrs.get(name) ?? null,
      setAttribute: (name: string, value: string) => attrs.set(name, value),
    },
  })
  vi.stubGlobal('localStorage', {
    getItem: blockedStorage ? blocked : (key: string) => store.get(key) ?? null,
    setItem: blockedStorage ? blocked : (key: string, value: string) => store.set(key, value),
  })
  const win = new EventTarget()
  const matchMedia = () => query
  Object.assign(win, { matchMedia })
  vi.stubGlobal('window', win)
  vi.stubGlobal('matchMedia', matchMedia)
  return {
    attrs,
    store,
    setDeviceDark: (value: boolean) => {
      query.matches = value
      listeners.forEach((fn) => fn())
    },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('theme switcher', () => {
  it('writes the choice under the shared key and sets data-theme on <html>', () => {
    const page = fakePage()
    setTheme('dark')
    expect(page.store.get(THEME_KEY)).toBe('dark')
    expect(page.attrs.get('data-theme')).toBe('dark')
    setTheme('light')
    expect(page.store.get(THEME_KEY)).toBe('light')
    expect(page.attrs.get('data-theme')).toBe('light')
    expect(currentTheme()).toBe('light')
  })

  it('resolves System from the device setting', () => {
    const page = fakePage({ prefersDark: true })
    setTheme('system')
    expect(page.store.get(THEME_KEY)).toBe('system')
    expect(page.attrs.get('data-theme')).toBe('dark')
  })

  it('defaults to System and still applies when storage is blocked', () => {
    const page = fakePage({ blockedStorage: true })
    expect(readTheme()).toBe('system')
    setTheme('dark')
    expect(page.attrs.get('data-theme')).toBe('dark')
    expect(currentTheme()).toBe('dark')
  })

  it('tells other switchers on the page about the change', () => {
    fakePage()
    const heard = vi.fn()
    window.addEventListener('boon-theme-change', heard)
    setTheme('dark')
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('shows Light / Dark / System in the user menu and the phone drawer, System by default', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <AppShell appName="Store" navLabel="Store" sections={[{ id: 'a', items: [{ to: '/', label: 'Home', icon: 'home' }] }]} user={{ name: 'Asha K', role: 'Owner' }} onLogout={() => {}} loggingOut={false}>
          <p>Body</p>
        </AppShell>
      </MemoryRouter>,
    )
    expect(html.match(/role="group"/g)).toHaveLength(2)
    for (const label of ['Light', 'Dark', 'System']) expect(html.match(new RegExp(`>${label}</button>`, 'g'))).toHaveLength(2)
    expect(html.match(/aria-pressed="true"[^>]*>System</g)).toHaveLength(2)
  })
})

describe.each([
  ['admin', adminHtml],
  ['store', storeHtml],
  ['pos', posHtml],
  ['ops', opsHtml],
])('%s index.html theme script', (_app, html) => {
  const source = html.match(/<script id="boon-theme">([\s\S]*?)<\/script>/)?.[1] ?? ''
  const run = () => new Function(source)()

  beforeEach(() => {
    expect(source).toContain(THEME_KEY)
    // It must run before the stylesheet and the app bundle, so the first paint already has the theme.
    expect(html.indexOf('boon-theme')).toBeLessThan(html.indexOf('<link href='))
    expect(html.indexOf('boon-theme')).toBeLessThan(html.indexOf('type="module"'))
  })

  it('applies the saved choice', () => {
    const page = fakePage({ saved: 'dark' })
    run()
    expect(page.attrs.get('data-theme')).toBe('dark')
    expect(page.attrs.get('data-theme-choice')).toBe('dark')
  })

  it('follows the device on System, including later changes', () => {
    const page = fakePage()
    run()
    expect(page.attrs.get('data-theme')).toBe('light')
    page.setDeviceDark(true)
    expect(page.attrs.get('data-theme')).toBe('dark')
  })

  it('falls back to System when storage is blocked', () => {
    const page = fakePage({ prefersDark: true, blockedStorage: true })
    run()
    expect(page.attrs.get('data-theme-choice')).toBe('system')
    expect(page.attrs.get('data-theme')).toBe('dark')
  })
})
