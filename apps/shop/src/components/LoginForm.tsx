import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { ApiError, errorMessage } from '../lib/api.ts'
import { usePublicSettings } from '../lib/settings.ts'
import { googleLoginHref, phoneLogin, pollWhatsAppLogin, requestEmailCode, requestOtp, startWhatsAppLogin, verifyEmailCode, verifyOtp, type WhatsAppChallenge } from '../lib/shop.ts'

export const MOBILE_RE = /^[6-9]\d{9}$/
const input =
  'field mt-1 h-12 rounded-pill px-5'
const primary =
  'btn-primary btn-lg w-full'

function useCountdown() {
  const [until, setUntil] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (until <= now) return
    const t = setTimeout(() => setNow(Date.now()), 1000)
    return () => clearTimeout(t)
  }, [until, now])
  const start = (seconds: number) => {
    const t = Date.now()
    setNow(t)
    setUntil(t + seconds * 1000)
  }
  return { left: Math.max(0, Math.ceil((until - now) / 1000)), start }
}

const secondsFrom = (err: unknown) =>
  err instanceof ApiError && typeof err.data.retryAfterSeconds === 'number' ? err.data.retryAfterSeconds : 0

const LOGIN_ERRORS: Record<string, string> = {
  google_failed: 'Google sign-in did not complete. Please try again or use another option.',
  google_linked_elsewhere: 'That Google account is already linked to another Boon Baby account.',
}

function GoogleButton() {
  const location = useLocation()
  return (
    <a href={googleLoginHref(`${location.pathname}${location.search}`)} className="btn-secondary btn-lg w-full gap-3">
      <svg aria-hidden viewBox="0 0 24 24" className="size-5">
        <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z" />
        <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3a7.2 7.2 0 0 1-10.8-3.8h-4v3.1A12 12 0 0 0 12 24z" />
        <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1z" />
        <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1A7.2 7.2 0 0 1 12 4.8z" />
      </svg>
      Continue with Google
    </a>
  )
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function EmailCodeForm() {
  const qc = useQueryClient()
  const id = useId()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cooldown = useCountdown()

  const send = async (e?: FormEvent) => {
    e?.preventDefault()
    setError(null)
    if (!EMAIL_RE.test(email.trim())) return setError('Enter a valid email address.')
    setBusy(true)
    try {
      const res = await requestEmailCode(email.trim())
      cooldown.start(res.cooldownSeconds)
      setSent(true)
      setCode('')
    } catch (err) {
      const wait = secondsFrom(err)
      if (wait > 0) cooldown.start(wait)
      setError(errorMessage(err, 'Could not send the code. Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  const verify = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!/^\d{6}$/.test(code)) return setError('Enter the 6-digit code.')
    setBusy(true)
    try {
      await verifyEmailCode(qc, email.trim(), code)
    } catch (err) {
      const left = err instanceof ApiError ? err.data.attemptsLeft : undefined
      const base = errorMessage(err, 'Could not check the code. Please try again.')
      setError(typeof left === 'number' ? `${base}. ${left} attempt${left === 1 ? '' : 's'} left.` : base)
      setBusy(false)
    }
  }

  return (
    <div>
      {!sent ? (
        <form onSubmit={send} noValidate className="grid gap-3">
          <div>
            <label htmlFor={`${id}-email`} className="label mb-0">Email</label>
            <input id={`${id}-email`} type="email" className={input} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={254} required />
          </div>
          <button type="submit" className="btn-secondary btn-lg w-full" disabled={busy || cooldown.left > 0}>
            {busy ? 'Sending…' : cooldown.left > 0 ? `Email me a code in ${cooldown.left}s` : 'Email me a code'}
          </button>
        </form>
      ) : (
        <form onSubmit={verify} noValidate className="grid gap-3">
          <p className="text-sm">
            Code sent to <strong>{email.trim()}</strong>{' '}
            <button type="button" className="font-medium text-berry-700 underline" onClick={() => { setSent(false); setError(null) }}>
              Change
            </button>
          </p>
          <div>
            <label htmlFor={`${id}-code`} className="label mb-0">6-digit code</label>
            <input
              id={`${id}-code`}
              className={`${input} tracking-[0.5em]`}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              autoFocus
            />
          </div>
          <button type="submit" className={primary} disabled={busy}>
            {busy ? 'Checking…' : 'Verify and continue'}
          </button>
          <button
            type="button"
            onClick={() => send()}
            disabled={busy || cooldown.left > 0}
            className="text-sm font-medium text-ink underline disabled:text-ink/40 disabled:no-underline"
          >
            {cooldown.left > 0 ? `Resend code in ${cooldown.left}s` : 'Resend code'}
          </button>
        </form>
      )}
      <div aria-live="polite" className="mt-2 min-h-6 text-sm">
        {error && <p className="text-berry-700">{error}</p>}
      </div>
    </div>
  )
}

/** Locally drawn QR (rows of "0"/"1" from the API): no image service and nothing new for the CSP. */
function QrCode({ rows, label }: { rows: string[]; label: string }) {
  const size = rows.length + 8
  const path = rows.flatMap((row, y) => [...row].map((cell, x) => (cell === '1' ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('')
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} className="mx-auto size-44 rounded-lg bg-white" shapeRendering="crispEdges">
      <path d={path} fill="#000" />
    </svg>
  )
}

const WA_MESSAGES: Record<string, string> = {
  expired: 'This code expired. Please start again.',
  mismatch: 'The code was sent from a different WhatsApp number. Please send it from the number you entered.',
  used: 'This code was already used. Please start again.',
  denied: 'Login was declined on WhatsApp.',
  failed: 'We could not send the confirmation on WhatsApp. Please log in with an OTP instead.',
  browser: 'Please start the login again in this browser.',
}

/** "Message us the code" login: the customer sends the code from their WhatsApp; this page polls until it arrives. */
function WhatsAppVerify({ challenge, mobile, onBack }: { challenge: WhatsAppChallenge; mobile: string; onBack: () => void }) {
  const qc = useQueryClient()
  const [ended, setEnded] = useState<string | null>(null)
  const [pollError, setPollError] = useState(false)
  const [awaiting, setAwaiting] = useState(false)

  useEffect(() => {
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      try {
        const status = await pollWhatsAppLogin(qc, challenge, abort.signal)
        setPollError(false)
        if (status === 'verified') return
        if (status === 'awaiting_confirm') setAwaiting(true)
        else if (status !== 'pending') return setEnded(status)
      } catch (err) {
        if (abort.signal.aborted) return
        if (err instanceof ApiError && err.status === 404) return setEnded('expired')
        if (err instanceof ApiError && err.status === 401) return setEnded('browser')
        setPollError(true)
      }
      timer = setTimeout(tick, 2500)
    }
    timer = setTimeout(tick, 2500)
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [qc, challenge])

  return (
    <div className="mt-6 grid gap-4">
      <p className="text-sm">
        Logging in as <strong>+91 {mobile}</strong>{' '}
        <button type="button" className="font-medium text-berry-700 underline" onClick={onBack}>
          Change
        </button>
      </p>
      {ended ? (
        <>
          <p className="text-sm text-berry-700" role="alert">{WA_MESSAGES[ended] ?? WA_MESSAGES.expired}</p>
          <button type="button" className={primary} onClick={onBack}>{ended === 'failed' ? 'Use OTP instead' : 'Start again'}</button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted">
            Tap the button, then press send in WhatsApp. Send it from the number above. Then tap &lsquo;Yes, log me in&rsquo; in WhatsApp. This page logs you in by itself.
          </p>
          <a href={challenge.link} target="_blank" rel="noopener noreferrer" className={primary}>
            Open WhatsApp and send code
          </a>
          <div className="hidden rounded-card border border-line p-4 text-center md:block">
            <p className="mb-3 text-sm text-muted">On a computer? Scan with your phone camera.</p>
            <QrCode rows={challenge.qr} label="QR code that opens WhatsApp with your login code" />
          </div>
          <p className="text-center text-sm">
            Your code: <strong className="font-mono tracking-[0.3em]">{challenge.code}</strong>
          </p>
          <p aria-live="polite" className="text-center text-sm text-muted">
            {pollError ? 'Connection problem, still trying…' : awaiting ? "Now tap 'Yes, log me in' in WhatsApp." : 'Waiting for your message…'}
          </p>
        </>
      )}
    </div>
  )
}

/** Google and email-code sign-in, each shown only once configured on the server. */
function OtherLoginOptions() {
  const { login } = usePublicSettings()
  const [params] = useSearchParams()
  const loginError = LOGIN_ERRORS[params.get('login_error') ?? '']
  if (!login.google && !login.email) return null
  return (
    <div className="mt-6">
      <div className="flex items-center gap-3 text-xs uppercase tracking-wide text-muted">
        <span aria-hidden className="h-px flex-1 bg-line" />
        or
        <span aria-hidden className="h-px flex-1 bg-line" />
      </div>
      {loginError && (
        <p role="alert" className="mt-4 text-sm text-berry-700">
          {loginError}
        </p>
      )}
      <div className="mt-4 grid gap-4">
        {login.google && <GoogleButton />}
        {login.email && <EmailCodeForm />}
      </div>
    </div>
  )
}

export function LoginForm() {
  const qc = useQueryClient()
  const id = useId()
  const [name, setName] = useState('')
  const [mobile, setMobile] = useState('')
  const [otp, setOtp] = useState('')
  const [step, setStep] = useState<'details' | 'otp' | 'whatsapp'>('details')
  const [challenge, setChallenge] = useState<WhatsAppChallenge | null>(null)
  const { login } = usePublicSettings()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const cooldown = useCountdown()
  const phone = `+91${mobile}`

  const signIn = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!name.trim()) return setError('Please enter your name.')
    if (!MOBILE_RE.test(mobile)) return setError('Enter a valid 10-digit mobile number starting with 6-9.')
    setBusy(true)
    try {
      await phoneLogin(qc, name.trim(), phone)
    } catch (err) {
      setError(errorMessage(err, 'Could not sign in. Please try again.'))
      setBusy(false)
    }
  }

  const send = async (e?: FormEvent) => {
    e?.preventDefault()
    setError(null)
    if (!name.trim()) return setError('Please enter your name.')
    if (!MOBILE_RE.test(mobile)) return setError('Enter a valid 10-digit mobile number starting with 6-9.')
    setBusy(true)
    try {
      const res = await requestOtp(name.trim(), phone)
      cooldown.start(res.cooldownSeconds)
      setStep('otp')
      setOtp('')
      setStatus('OTP will arrive on your WhatsApp shortly.')
    } catch (err) {
      const wait = secondsFrom(err)
      if (wait > 0) cooldown.start(wait)
      setError(errorMessage(err, 'Could not send OTP. Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  const startWhatsApp = async () => {
    setError(null)
    if (!name.trim()) return setError('Please enter your name.')
    if (!MOBILE_RE.test(mobile)) return setError('Enter a valid 10-digit mobile number starting with 6-9.')
    setBusy(true)
    try {
      setChallenge(await startWhatsAppLogin(name.trim(), phone))
      setStep('whatsapp')
      setStatus(null)
    } catch (err) {
      setError(errorMessage(err, 'Could not start WhatsApp verification. Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  const verify = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!/^\d{6}$/.test(otp)) return setError('Enter the 6-digit OTP.')
    setBusy(true)
    try {
      await verifyOtp(qc, phone, otp)
    } catch (err) {
      const left = err instanceof ApiError ? err.data.attemptsLeft : undefined
      const base = errorMessage(err, 'Could not verify OTP. Please try again.')
      setError(typeof left === 'number' ? `${base}. ${left} attempt${left === 1 ? '' : 's'} left.` : base)
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-sm">
      <h1 className="type-h1">Log in or sign up</h1>
      <p className="mt-1 text-sm text-muted">
        {login.otp ? 'We will send a one-time password to your WhatsApp.' : 'Enter your name and mobile number to continue.'}
      </p>

      {step === 'details' ? (
        <form onSubmit={login.otp ? send : signIn} noValidate className="mt-6 grid gap-4">
          <div>
            <label htmlFor={`${id}-name`} className="label mb-0">Name</label>
            <input id={`${id}-name`} className={input} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} required />
          </div>
          <div>
            <label htmlFor={`${id}-mobile`} className="label mb-0">Mobile number</label>
            <div className="relative">
              <span className="pointer-events-none absolute left-5 top-1/2 mt-0.5 -translate-y-1/2 text-base text-muted" aria-hidden>+91</span>
              <input
                id={`${id}-mobile`}
                className={`${input} pl-14`}
                value={mobile}
                onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                inputMode="numeric"
                autoComplete="tel-national"
                aria-describedby={`${id}-mobile-hint`}
                required
              />
            </div>
            <p id={`${id}-mobile-hint`} className="mt-1 text-xs text-muted">10-digit Indian mobile number</p>
          </div>
          {login.otp ? (
            <button type="submit" className={primary} disabled={busy || cooldown.left > 0}>
              {busy ? 'Sending…' : cooldown.left > 0 ? `Send OTP in ${cooldown.left}s` : 'Send OTP'}
            </button>
          ) : (
            <button type="submit" className={primary} disabled={busy}>
              {busy ? 'Signing in…' : 'Continue'}
            </button>
          )}
          {login.whatsapp && (
            <button type="button" className="btn-secondary btn-lg w-full" onClick={startWhatsApp} disabled={busy}>
              Verify on WhatsApp
            </button>
          )}
        </form>
      ) : step === 'whatsapp' && challenge ? (
        <WhatsAppVerify challenge={challenge} mobile={mobile} onBack={() => { setStep('details'); setChallenge(null); setError(null) }} />
      ) : (
        <form onSubmit={verify} noValidate className="mt-6 grid gap-4">
          <p className="text-sm">
            Sent to <strong>+91 {mobile}</strong>{' '}
            <button type="button" className="font-medium text-berry-700 underline" onClick={() => { setStep('details'); setStatus(null); setError(null) }}>
              Change
            </button>
          </p>
          <div>
            <label htmlFor={`${id}-otp`} className="label mb-0">6-digit OTP</label>
            <input
              id={`${id}-otp`}
              className={`${input} tracking-[0.5em]`}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              autoFocus
            />
          </div>
          <button type="submit" className={primary} disabled={busy}>
            {busy ? 'Verifying…' : 'Verify and continue'}
          </button>
          <button
            type="button"
            onClick={() => send()}
            disabled={busy || cooldown.left > 0}
            className="text-sm font-medium text-ink underline disabled:text-ink/40 disabled:no-underline"
          >
            {cooldown.left > 0 ? `Resend OTP in ${cooldown.left}s` : 'Resend OTP'}
          </button>
        </form>
      )}

      <div aria-live="polite" className="mt-4 min-h-6 text-sm">
        {error ? <p className="text-berry-700">{error}</p> : status && <p className="text-leaf-700">{status}</p>}
      </div>
      <OtherLoginOptions />
    </div>
  )
}
