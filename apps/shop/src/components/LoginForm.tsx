import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { ApiError, errorMessage } from '../lib/api.ts'
import { requestOtp, verifyOtp } from '../lib/shop.ts'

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

export function LoginForm() {
  const qc = useQueryClient()
  const id = useId()
  const [name, setName] = useState('')
  const [mobile, setMobile] = useState('')
  const [otp, setOtp] = useState('')
  const [step, setStep] = useState<'details' | 'otp'>('details')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const cooldown = useCountdown()
  const phone = `+91${mobile}`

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
      <p className="mt-1 text-sm text-muted">We will send a one-time password to your WhatsApp.</p>

      {step === 'details' ? (
        <form onSubmit={send} noValidate className="mt-6 grid gap-4">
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
          <button type="submit" className={primary} disabled={busy || cooldown.left > 0}>
            {busy ? 'Sending…' : cooldown.left > 0 ? `Send OTP in ${cooldown.left}s` : 'Send OTP'}
          </button>
        </form>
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
    </div>
  )
}
