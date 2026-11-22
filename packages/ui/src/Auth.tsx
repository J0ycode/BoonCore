import { useEffect, useState, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type ReactNode } from 'react'
import { buttonClass, Spinner } from './Button.tsx'
import { Icon, type IconName } from './Icon.tsx'

const IST = 'Asia/Kolkata'

/** "Good Morning" before noon, "Good Afternoon" until 5 pm, then "Good Evening", by the shop's clock (IST). */
export function greetingFor(now: Date): string {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: IST }).format(now))
  if (hour < 12) return 'Good Morning'
  if (hour < 17) return 'Good Afternoon'
  return 'Good Evening'
}

/** "Friday, 20 Nov 2026" in IST. */
export function formatAuthDate(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: IST }).formatToParts(now)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('weekday')}, ${get('day')} ${get('month')} ${get('year')}`
}

/** "11:32 AM" in IST. */
export function formatAuthTime(now: Date): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: IST }).format(now)
}

/** The current time, refreshed at the start of every minute. */
export function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      const current = new Date()
      setNow(current)
      timer = setTimeout(tick, 60_000 - (current.getTime() % 60_000))
    }
    timer = setTimeout(tick, 60_000 - (Date.now() % 60_000))
    return () => clearTimeout(timer)
  }, [])
  return now
}

// Text inputs on the sign-in card: the dashboard control look (controlClass tokens; hover and focus come from the
// base input styles), taller with room for the leading icon. Placeholder uses the muted token for AA contrast.
const authControl =
  'min-h-12 w-full rounded-lg border border-line-strong bg-surface py-3 pl-11 text-base text-ink placeholder:text-muted sm:min-h-12 sm:text-base'

/** Login ID style input with a leading icon. Wrap in <Field labelHidden> for the label. */
export function AuthInput({ icon, className = '', ...rest }: InputHTMLAttributes<HTMLInputElement> & { icon: IconName }) {
  return (
    <div className="relative">
      <Icon name={icon} className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted" />
      <input className={`${authControl} pr-3 ${className}`} {...rest} />
    </div>
  )
}

/**
 * Browsers that can mask a text field. There the password is a masked text field, so the browser never offers to save
 * it or fills in a saved one: staff log in on shared desktops. Elsewhere it stays a password field marked new-password.
 */
export const canMaskText = () => typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('-webkit-text-security', 'disc')

/** Password input with a lock icon and a show/hide toggle; browsers are not offered it to save. Wrap in <Field labelHidden> for the label. */
export function AuthPasswordInput({ className = '', ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'autoComplete'>) {
  const [shown, setShown] = useState(false)
  const [masked] = useState(canMaskText)
  return (
    <div className="relative">
      <Icon name="lock" className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted" />
      <input
        type={shown || masked ? 'text' : 'password'}
        style={masked && !shown ? ({ WebkitTextSecurity: 'disc' } as CSSProperties) : undefined}
        autoComplete={masked ? 'off' : 'new-password'}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        data-lpignore="true"
        data-1p-ignore=""
        className={`${authControl} pr-12 ${className}`}
        {...rest}
      />
      <button
        type="button"
        aria-label="Show password"
        aria-pressed={shown}
        onClick={() => setShown((s) => !s)}
        className="absolute top-1/2 right-1 flex size-11 -translate-y-1/2 items-center justify-center rounded-lg text-muted hover:bg-mist hover:text-ink"
      >
        <Icon name={shown ? 'eyeOff' : 'eye'} />
      </button>
    </div>
  )
}

/** Full-width submit button for the sign-in card: the dashboard primary Button, large. */
export function AuthSubmit({ loading, loadingLabel, children, className = '', disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean; loadingLabel?: ReactNode }) {
  return (
    <button
      type="submit"
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass('primary', `w-full font-semibold ${className}`, 'lg')}
      {...rest}
    >
      {loading ? <Spinner /> : null}
      {loading ? (loadingLabel ?? 'Signing in…') : children}
      {!loading && <Icon name="arrowRight" className="size-5" />}
    </button>
  )
}

const FEATURES: { icon: IconName; label: string }[] = [
  { icon: 'till', label: 'POS' },
  { icon: 'inventory', label: 'Inventory' },
  { icon: 'reports', label: 'Reports' },
  { icon: 'users', label: 'Customers' },
  { icon: 'settings', label: 'Settings' },
]

/** Left column of the sign-in screen: logo, greeting, live IST date and time, feature row. */
export function AuthIntro() {
  const now = useMinuteClock()
  return (
    <div className="flex flex-col items-center text-center lg:items-start lg:text-left">
      <img src="/brand/logo-dark.png" alt="Boon Baby" width={600} height={180} className="h-14 w-auto sm:h-20 lg:h-24 dark:hidden" />
      <img src="/brand/logo-full.png" alt="Boon Baby" width={600} height={180} className="hidden h-14 w-auto sm:h-20 lg:h-24 dark:block" />
      <p className="mt-3 text-[11px] font-semibold tracking-[0.35em] text-muted uppercase sm:text-xs">Shop management system</p>
      <span aria-hidden="true" className="mt-2 block h-0.5 w-16 rounded-full bg-linear-to-r from-leaf via-sky to-berry" />
      <p className="mt-5 text-base text-muted sm:mt-8 sm:text-lg">{greetingFor(now)},</p>
      <p className="font-display text-2xl font-semibold text-ink sm:text-4xl">
        Welcome Back! <span aria-hidden="true">👋</span>
      </p>
      <p className="mt-1 text-sm text-muted sm:text-base">Please sign in to continue to Boon Baby.</p>
      <div className="mt-6 hidden items-center gap-4 rounded-xl border border-line bg-surface px-5 py-3.5 shadow-card sm:flex">
        <span className="flex items-center gap-2.5 text-ink">
          <Icon name="calendar" className="size-5 text-info" />
          <time dateTime={now.toISOString()}>{formatAuthDate(now)}</time>
        </span>
        <span aria-hidden="true" className="h-7 w-px bg-line" />
        <span className="flex items-center gap-2.5">
          <Icon name="clock" className="size-5 text-indigo" />
          <time dateTime={now.toISOString()} className="font-display text-xl font-semibold text-ink">{formatAuthTime(now)}</time>
        </span>
      </div>
      <ul aria-hidden="true" className="mt-8 hidden divide-x divide-line lg:flex">
        {FEATURES.map((f) => (
          <li key={f.label} className="flex flex-col items-center gap-1.5 px-5 first:pl-0 last:pr-0">
            <span className="flex size-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo">
              <Icon name={f.icon} />
            </span>
            <span className="text-xs text-muted">{f.label}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

const STREAKS = (
  <>
    <path d="M0 0h640C330 40 140 150 0 340z" fill="url(#auth-sheen)" />
    <path d="M0 340C140 150 330 40 640 0" stroke="url(#auth-streak)" strokeWidth="6" opacity="0.25" />
    <path d="M0 340C140 150 330 40 640 0" stroke="url(#auth-streak)" strokeWidth="1.5" />
    <path d="M0 250C110 130 260 45 470 0" stroke="url(#auth-streak)" strokeWidth="1" opacity="0.6" />
  </>
)

/** Soft curved light streaks in the top-left and bottom-right corners (one gradient set shared by both), in brand tokens; fainter in light. */
export function AuthBackdrop() {
  return (
    <>
      <svg aria-hidden="true" focusable="false" viewBox="0 0 640 360" fill="none" className="pointer-events-none absolute top-0 left-0 w-[min(90vw,760px)] opacity-40 dark:opacity-70">
        <defs>
          <linearGradient id="auth-streak" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopOpacity="0" style={{ stopColor: 'var(--color-tangerine)' }} />
            <stop offset="0.35" stopOpacity="0.8" style={{ stopColor: 'var(--color-tangerine)' }} />
            <stop offset="0.7" stopOpacity="0.55" style={{ stopColor: 'var(--color-berry)' }} />
            <stop offset="1" stopOpacity="0" style={{ stopColor: 'var(--color-indigo)' }} />
          </linearGradient>
          <linearGradient id="auth-sheen" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopOpacity="0.14" style={{ stopColor: 'var(--color-indigo)' }} />
            <stop offset="1" stopOpacity="0" style={{ stopColor: 'var(--color-indigo)' }} />
          </linearGradient>
        </defs>
        {STREAKS}
      </svg>
      <svg aria-hidden="true" focusable="false" viewBox="0 0 640 360" fill="none" className="pointer-events-none absolute right-0 bottom-0 w-[min(90vw,760px)] rotate-180 opacity-40 dark:opacity-70">
        {STREAKS}
      </svg>
    </>
  )
}
