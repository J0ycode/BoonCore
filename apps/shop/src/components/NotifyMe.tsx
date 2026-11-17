import { useId, useState, type FormEvent } from 'react'
import { errorMessage, request } from '../lib/api.ts'

/** "Notify me" for a sold-out size: phone or email. We tell the customer once the size is back. */
export function NotifyMe({ variantId, sizeLabel }: { variantId: number; sizeLabel: string }) {
  const id = useId()
  const [contact, setContact] = useState('')
  const [state, setState] = useState<{ status: 'idle' | 'saving' | 'done' | 'error'; message?: string }>({ status: 'idle' })

  async function submit(e: FormEvent) {
    e.preventDefault()
    const value = contact.trim()
    if (!value) {
      setState({ status: 'error', message: 'Enter your phone number or email.' })
      return
    }
    setState({ status: 'saving' })
    try {
      const body = value.includes('@') ? { variantId, email: value } : { variantId, phone: value }
      await request('POST', '/back-in-stock', body)
      setState({ status: 'done' })
    } catch (err) {
      setState({ status: 'error', message: errorMessage(err, 'Could not save your request. Please try again.') })
    }
  }

  if (state.status === 'done') {
    return (
      <p role="status" className="mt-6 rounded-card bg-leaf-50 p-4 text-sm text-leaf-700">
        Thanks! We will let you know when size {sizeLabel} is back in stock.
      </p>
    )
  }
  return (
    <form onSubmit={submit} className="mt-6 rounded-card border border-line p-4" noValidate>
      <label htmlFor={`${id}-contact`} className="text-sm font-semibold">
        Size {sizeLabel} is out of stock. Notify me when it is back
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <input
          id={`${id}-contact`}
          type="text"
          inputMode="email"
          autoComplete="email"
          placeholder="Phone number or email"
          value={contact}
          onChange={(e) => setContact(e.target.value)}
          aria-describedby={state.status === 'error' ? `${id}-error` : undefined}
          aria-invalid={state.status === 'error'}
          className="field min-w-0 flex-1"
          maxLength={200}
        />
        <button type="submit" className="btn-primary" disabled={state.status === 'saving'} aria-busy={state.status === 'saving'}>
          {state.status === 'saving' ? 'Saving…' : 'Notify me'}
        </button>
      </div>
      {state.status === 'error' && (
        <p id={`${id}-error`} role="alert" className="mt-2 text-sm text-berry-700">
          {state.message}
        </p>
      )}
    </form>
  )
}
