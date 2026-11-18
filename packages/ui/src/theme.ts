export type ThemeChoice = 'light' | 'dark' | 'system'

/** One key for every staff app, stored per device. The inline script in each index.html reads the same key. */
export const THEME_KEY = 'boon.theme'
const CHANGE_EVENT = 'boon-theme-change'

export const themeOptions: { value: ThemeChoice; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
]

const isChoice = (value: unknown): value is ThemeChoice => value === 'light' || value === 'dark' || value === 'system'

/** The saved choice, or System when nothing is saved or storage is blocked. */
export function readTheme(): ThemeChoice {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    if (isChoice(saved)) return saved
  } catch {
    // Storage can be blocked (private mode, no DOM); fall back to the device setting.
  }
  return 'system'
}

/** The choice in effect on this page: the one on <html> (set before first paint), else the saved one. */
export function currentTheme(): ThemeChoice {
  const onPage = typeof document === 'undefined' ? null : document.documentElement.getAttribute('data-theme-choice')
  return isChoice(onPage) ? onPage : readTheme()
}

const prefersDark = () => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches

/** Sets data-theme (light or dark) on <html>; for System the inline script keeps it in step with the device. */
export function applyTheme(choice: ThemeChoice) {
  const root = document.documentElement
  root.setAttribute('data-theme-choice', choice)
  root.setAttribute('data-theme', choice === 'system' ? (prefersDark() ? 'dark' : 'light') : choice)
}

/** Saves the choice for this device and applies it at once. */
export function setTheme(choice: ThemeChoice) {
  try {
    localStorage.setItem(THEME_KEY, choice)
  } catch {
    // Storage can be blocked; the theme still applies for this visit.
  }
  applyTheme(choice)
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGE_EVENT))
}

/** Lets every switcher on the page (user menu and drawer) show the same choice. */
export function subscribeTheme(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange)
  return () => window.removeEventListener(CHANGE_EVENT, onChange)
}
