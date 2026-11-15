import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { errorMessage, request } from '../lib/api.ts'
import { CloseIcon } from './Icons.tsx'

const KEY = 'bb.newsletter.dismissed'
const DELAY_MS = 15_000

function seen() {
  try {
    return localStorage.getItem(KEY) !== null
  } catch {
    return true
  }
}

function remember() {
  try {
    localStorage.setItem(KEY, '1')
  } catch {
    // Storage unavailable: the popup may show again next visit, which is acceptable.
  }
}

/** Email signup used by the popup and the homepage newsletter band. */
export function NewsletterForm({ inline = false }: { inline?: boolean }) {
  const id = useId()
  const [email, setEmail] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'done'>('idle')
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('Enter a valid email address.')
    setState('sending')
    try {
      await request<void>('POST', '/newsletter', { email: email.trim() })
      setState('done')
    } catch (err) {
      setError(errorMessage(err, 'Could not subscribe. Please try again.'))
      setState('idle')
    }
  }

  if (state === 'done') {
    return (
      <p role="status" className="alert-success mt-4">
        Thanks! You are subscribed.
      </p>
    )
  }

  return (
    <form onSubmit={submit} noValidate className="mt-4">
      <label htmlFor={`${id}-email`} className={inline ? 'sr-only' : 'label'}>
        Email address
      </label>
      <div className={inline ? 'flex flex-col gap-3 sm:flex-row' : 'grid gap-3'}>
        <input
          id={`${id}-email`}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          maxLength={254}
          required
          placeholder={inline ? 'Your email address' : undefined}
          aria-describedby={`${id}-error`}
          className="field h-12 flex-1 rounded-pill px-5"
        />
        <button type="submit" disabled={state === 'sending'} className="btn-primary btn-lg">
          {state === 'sending' ? 'Subscribing…' : 'Subscribe'}
        </button>
      </div>
      <p id={`${id}-error`} role="alert" className="mt-2 min-h-5 text-sm text-berry-700">
        {error}
      </p>
    </form>
  )
}

/** Native modal <dialog>: browser provides the focus trap, inert background and Esc-to-close. */
export function NewsletterPopup() {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()

  useEffect(() => {
    if (seen()) return
    const t = setTimeout(() => {
      remember()
      ref.current?.showModal()
    }, DELAY_MS)
    return () => clearTimeout(t)
  }, [])

  const close = () => ref.current?.close()

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      className="m-auto w-[min(92vw,28rem)] rounded-card bg-white p-6 text-ink shadow-lift backdrop:bg-night/50 sm:p-8"
      onClick={(e) => e.target === ref.current && close()}
    >
      <div className="flex items-start justify-between gap-4">
        <h2 id={`${id}-title`} className="type-h3 text-xl">
          Join the Boon Baby family
        </h2>
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="-mr-2 -mt-2 grid size-11 shrink-0 place-items-center rounded-full hover:bg-mist"
        >
          <CloseIcon width={20} height={20} />
        </button>
      </div>
      <p className="mt-2 text-sm text-muted">Get new arrivals, offers and baby-care tips in your inbox.</p>
      <NewsletterForm />
    </dialog>
  )
}
