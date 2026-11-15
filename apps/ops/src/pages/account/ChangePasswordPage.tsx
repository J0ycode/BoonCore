import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Banner, Button, Card, Page } from '@boon/ui'
import { changePassword } from '../../lib/api.ts'
import { errorMessage, fieldClass } from '../../components/shared.tsx'

const MIN_LENGTH = 6

export function ChangePasswordPage() {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [mismatch, setMismatch] = useState(false)
  const save = useMutation({
    mutationFn: () => changePassword(current, next),
    onSuccess: () => {
      setCurrent('')
      setNext('')
      setConfirm('')
    },
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (next !== confirm) {
      setMismatch(true)
      return
    }
    setMismatch(false)
    save.mutate()
  }

  return (
    <Page title="Change password" narrow>
      <Card>
        <form onSubmit={onSubmit} className="space-y-4">
          {save.isSuccess && (
            <Banner tone="success" title="Password changed">
              You stay signed in here. Other devices were signed out.
            </Banner>
          )}
          {save.isError && <Banner tone="critical">{errorMessage(save.error)}</Banner>}
          {mismatch && <Banner tone="critical">The new passwords do not match.</Banner>}
          <div>
            <label htmlFor="current-password" className="block text-sm font-medium">Current password</label>
            <input
              id="current-password"
              type="password"
              autoComplete="current-password"
              required
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              className={`${fieldClass} mt-1 w-full`}
            />
          </div>
          <div>
            <label htmlFor="new-password" className="block text-sm font-medium">New password</label>
            <input
              id="new-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={MIN_LENGTH}
              maxLength={200}
              value={next}
              onChange={(e) => setNext(e.target.value)}
              aria-describedby="new-password-hint"
              className={`${fieldClass} mt-1 w-full`}
            />
            <p id="new-password-hint" className="mt-1 text-xs text-ink/60">At least {MIN_LENGTH} characters.</p>
          </div>
          <div>
            <label htmlFor="confirm-password" className="block text-sm font-medium">Confirm new password</label>
            <input
              id="confirm-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={MIN_LENGTH}
              maxLength={200}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className={`${fieldClass} mt-1 w-full`}
            />
          </div>
          <Button type="submit" variant="primary" loading={save.isPending} loadingLabel="Saving…">
            Change password
          </Button>
        </form>
      </Card>
    </Page>
  )
}
