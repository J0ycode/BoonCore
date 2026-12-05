import { browserSupportsWebAuthn, startAuthentication, startRegistration, WebAuthnError } from '@simplewebauthn/browser'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { Button } from './Button.tsx'
import { Dialog } from './Dialog.tsx'
import { Icon } from './Icon.tsx'
import { Banner } from './States.tsx'

/** Fingerprint / Face ID sign-in (WebAuthn passkeys). Owner and developer accounts only; the API enforces it. */
export const PASSKEY_ROLES = ['OWNER', 'DEVELOPER']
const BASE = '/api/admin/auth/passkey'

type Passkey = { id: number; deviceName: string | null; createdAt: string; lastUsedAt: string | null }

async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(data?.error ?? 'Something went wrong. Please try again.')
  }
  return (res.status === 204 ? undefined : await res.json()) as T
}

const message = (err: unknown) => {
  // The user closed or cancelled the phone's prompt: not worth an alarming error.
  if (err instanceof WebAuthnError && err.code === 'ERROR_CEREMONY_ABORTED') return 'Cancelled.'
  if (err instanceof Error && err.name === 'NotAllowedError') return 'Cancelled or timed out. Please try again.'
  return err instanceof Error ? err.message : 'Something went wrong. Please try again.'
}

/**
 * "This phone has fingerprint / Face ID set up" marker. A cookie on the shared parent domain (boonbaby.in), so setting
 * it up in one staff app shows the sign-in button in all of them. It only hides or shows the button; the API decides.
 */
const MARK = 'bb_pk'
const parentDomain = () => {
  const parts = location.hostname.split('.')
  return parts.length >= 3 ? `; domain=.${parts.slice(-2).join('.')}` : ''
}
export const hasPasskeyMark = () => document.cookie.split('; ').some((c) => c === `${MARK}=1`)
const setPasskeyMark = (on: boolean) => {
  document.cookie = `${MARK}=${on ? '1' : ''}; path=/; max-age=${on ? 400 * 24 * 3600 : 0}; SameSite=Lax; Secure${parentDomain()}`
}

/** True when this device has a built-in fingerprint / Face ID authenticator. Resolves once. */
export function usePlatformAuthenticator(): boolean {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    if (!browserSupportsWebAuthn()) return
    let live = true
    PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
      .then((ok) => live && setAvailable(ok))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  return available
}

/** Login screen button. `onSignedIn` gets the same user object as the password sign-in. */
export function PasskeySignIn<U>({ onSignedIn }: { onSignedIn: (user: U) => void }) {
  const available = usePlatformAuthenticator()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Only on phones where an owner or developer has set up fingerprint / Face ID.
  if (!available || !hasPasskeyMark()) return null

  const signIn = async () => {
    setBusy(true)
    setError(null)
    try {
      const { options } = await call<{ options: Parameters<typeof startAuthentication>[0]['optionsJSON'] }>('POST', '/login/options', {})
      const response = await startAuthentication({ optionsJSON: options })
      const { user } = await call<{ user: U }>('POST', '/login/verify', { response })
      setPasskeyMark(true)
      onSignedIn(user)
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-4 space-y-3">
      <Button className="w-full" icon="fingerprint" onClick={signIn} loading={busy} loadingLabel="Waiting for your phone…">
        Sign in with fingerprint or Face ID
      </Button>
      {error && <Banner>{error}</Banner>}
    </div>
  )
}

/** Account menu item for owners and developers: set up, list and remove fingerprint / Face ID sign-in. */
export function PasskeyMenuItem({ role, className }: { role: string; className: string }) {
  const available = usePlatformAuthenticator()
  const [open, setOpen] = useState(false)
  if (!available || !PASSKEY_ROLES.includes(role)) return null
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        <Icon name="fingerprint" className="size-4 text-ink/60" />
        Use fingerprint / Face ID on this phone
      </button>
      {open && <PasskeyDialog onClose={() => setOpen(false)} />}
    </>
  )
}

function PasskeyDialog({ onClose }: { onClose: () => void }) {
  const passwordId = useId()
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const load = () =>
    call<{ passkeys: Passkey[] }>('GET', '')
      .then((r) => {
        setPasskeys(r.passkeys)
        // No phones left on this account: hide the sign-in button on this phone too.
        if (r.passkeys.length === 0) setPasskeyMark(false)
        setLoadError(null)
      })
      .catch((err: unknown) => setLoadError(message(err)))

  useEffect(() => {
    void load()
  }, [])

  const enrol = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setDone(false)
    try {
      const { options } = await call<{ options: Parameters<typeof startRegistration>[0]['optionsJSON'] }>('POST', '/register/options', { password })
      const response = await startRegistration({ optionsJSON: options })
      await call('POST', '/register/verify', { response })
      setPasskeyMark(true)
      setPassword('')
      setDone(true)
      await load()
    } catch (err) {
      setError(err instanceof WebAuthnError && err.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' ? 'This phone is already set up.' : message(err))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (id: number) => {
    setError(null)
    try {
      await call('DELETE', `/${id}`)
      await load()
    } catch (err) {
      setError(message(err))
    }
  }

  return (
    <Dialog open title="Fingerprint / Face ID sign-in" onClose={onClose}>
      <div className="space-y-4">
        {done && <Banner tone="success">Done. Use "Sign in with fingerprint or Face ID" on the login screen.</Banner>}
        {error && <Banner>{error}</Banner>}
        <form onSubmit={enrol} className="space-y-3">
          <p className="text-sm text-ink/70">Enter your password to use fingerprint / Face ID on this phone.</p>
          <div>
            <label htmlFor={passwordId} className="block text-sm font-medium">Password</label>
            <input
              id={passwordId}
              type="password"
              autoComplete="current-password"
              required
              maxLength={200}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-md border border-line bg-surface px-3 text-sm"
            />
          </div>
          <Button type="submit" variant="primary" icon="fingerprint" loading={busy} loadingLabel="Waiting for your phone…">
            Use fingerprint / Face ID on this phone
          </Button>
        </form>
        <section aria-label="Phones set up">
          <h3 className="text-sm font-semibold">Phones set up</h3>
          {loadError && <Banner>{loadError}</Banner>}
          {!passkeys && !loadError && <p className="mt-1 text-sm text-ink/60">Loading…</p>}
          {passkeys?.length === 0 && <p className="mt-1 text-sm text-ink/60">None yet.</p>}
          {passkeys && passkeys.length > 0 && (
            <ul className="mt-1 divide-y divide-line">
              {passkeys.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span>
                    {p.deviceName ?? 'Phone'}
                    <span className="block text-xs text-ink/60">
                      Added {new Date(p.createdAt).toLocaleDateString('en-IN')}
                      {p.lastUsedAt && ` · last used ${new Date(p.lastUsedAt).toLocaleDateString('en-IN')}`}
                    </span>
                  </span>
                  <Button size="sm" variant="critical" icon="trash" onClick={() => remove(p.id)} aria-label={`Remove ${p.deviceName ?? 'phone'}`}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Dialog>
  )
}
