import { useId, useState, type ReactNode } from 'react'
import { Button, IconButton } from './Button.tsx'
import { Dialog } from './Dialog.tsx'
import { Checkbox, Field, Input, Textarea } from './Form.tsx'
import { Banner } from './States.tsx'

export const DELETE_REASON_MIN = 3

export type DeleteValues = { reason: string; password: string; confirm: string; restock: boolean; choice: string }

/** Why the destructive button is still disabled, or null when the form is complete. Mirrors the server's checks. */
export function deleteFormProblem(
  values: Pick<DeleteValues, 'reason' | 'password' | 'confirm' | 'choice'>,
  rules: { confirmText?: string; choices?: readonly { value: string }[]; blocked?: boolean; credentials?: boolean },
): string | null {
  if (rules.blocked) return 'This cannot be deleted'
  if (rules.choices && rules.choices.length > 0 && !rules.choices.some((c) => c.value === values.choice)) return 'Choose what to delete'
  if (rules.credentials === false) return rules.confirmText && !confirmMatches(values.confirm, rules.confirmText) ? `Type ${rules.confirmText} to confirm` : null
  if (values.reason.trim().length < DELETE_REASON_MIN) return `Give a reason (at least ${DELETE_REASON_MIN} characters)`
  if (values.password.length === 0) return 'Enter your password'
  if (rules.confirmText && !confirmMatches(values.confirm, rules.confirmText)) return `Type ${rules.confirmText} to confirm`
  return null
}

/** Case and surrounding spaces are forgiven; phones also match on their last 10 digits. */
export function confirmMatches(typed: string, expected: string) {
  const a = typed.trim().toUpperCase()
  const b = expected.trim().toUpperCase()
  if (a === b) return true
  const digits = (s: string) => s.replace(/\D/g, '')
  return /^\+?\d{10,}$/.test(b) && digits(a).length >= 10 && digits(a).slice(-10) === digits(b).slice(-10)
}

/** The row-end trash button. `name` completes the accessible name: "Delete <name>". */
export function DeleteButton({ name, onClick, disabled, size = 'sm' }: { name: string; onClick: () => void; disabled?: boolean; size?: 'sm' | 'md' }) {
  return (
    <IconButton
      icon="trash"
      label={`Delete ${name}`}
      size={size}
      onClick={onClick}
      disabled={disabled}
    />
  )
}

export type DeleteChoice = { value: string; label: string; help?: ReactNode }

export type DeleteDialogProps = {
  open: boolean
  onClose: () => void
  /** e.g. "Delete order BB-2026-000123" */
  title: string
  /** What will be deleted and what happens as a result. */
  consequences: ReactNode
  warnings?: string[]
  /** Set for high-impact deletes: the user must type this (order no., phone) before the button enables. */
  confirmText?: string
  /** Show the "Return items to stock" option with this default. */
  restock?: { defaultOn: boolean; label?: string; help?: ReactNode }
  /** Mutually exclusive ways to delete (e.g. keep orders / delete orders too). */
  choices?: DeleteChoice[]
  /** The record cannot be deleted: shown instead of the form, with an optional safer action. */
  blocked?: string | null
  alternative?: { label: string; onClick: (values: DeleteValues) => Promise<void> | void }
  actionLabel?: string
  /** False for low-impact deletes whose API takes no reason or password (CMS content). Default true. */
  credentials?: boolean
  /** Rejects with an Error whose message is shown in the dialog; resolves to close. */
  onConfirm: (values: DeleteValues) => Promise<void>
}

/** Shared confirmation for every delete: reason, password re-entry, optional type-to-confirm. */
export function DeleteDialog(props: DeleteDialogProps) {
  // Remounted per open so every opening starts empty.
  return (
    <Dialog open={props.open} title={props.title} onClose={props.onClose} size="lg">
      {props.open && <DeleteForm {...props} />}
    </Dialog>
  )
}

function DeleteForm({ onClose, consequences, warnings = [], confirmText, restock, choices, blocked, alternative, actionLabel = 'Delete', credentials = true, onConfirm }: DeleteDialogProps) {
  const [reason, setReason] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [restockOn, setRestockOn] = useState(restock?.defaultOn ?? false)
  const [choice, setChoice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const choiceName = useId()
  const values: DeleteValues = { reason: reason.trim(), password, confirm: confirm.trim(), restock: restockOn, choice }
  const problem = deleteFormProblem(values, { confirmText, choices, credentials })
  const altProblem = deleteFormProblem(values, { credentials })

  async function run(action: (v: DeleteValues) => Promise<void> | void) {
    setBusy(true)
    setError(null)
    try {
      await action(values)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete. Try again.')
      setBusy(false)
    }
  }

  return (
    // Not a <form>: the dialog is often opened from inside a page's own form, and forms cannot nest.
    <div
      className="space-y-4"
      onKeyDown={(e) => {
        // Enter in a field would otherwise submit the surrounding page form; here it confirms when the form is valid.
        if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return
        e.preventDefault()
        if (!blocked && !problem && !busy) void run(onConfirm)
      }}
    >
      <div className="text-sm">{consequences}</div>
      {blocked && <Banner tone="warning" title="Cannot delete">{blocked}</Banner>}
      {warnings.map((w) => (
        <Banner key={w} tone="warning">{w}</Banner>
      ))}
      {!blocked && choices && choices.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">What should happen?</legend>
          {choices.map((c) => (
            <label key={c.value} className="flex items-start gap-2.5 rounded-lg border border-line p-2.5 text-sm">
              <input type="radio" name={choiceName} value={c.value} checked={choice === c.value} onChange={() => setChoice(c.value)} className="mt-0.5" />
              <span>
                <span className="font-medium">{c.label}</span>
                {c.help && <span className="block text-ink/70">{c.help}</span>}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {!blocked && restock && (
        <Checkbox label={restock.label ?? 'Return items to stock'} help={restock.help} checked={restockOn} onChange={(e) => setRestockOn(e.target.checked)} />
      )}
      {credentials && (!blocked || alternative) && (
        <>
          <Field label="Reason">
            <Textarea rows={2} required minLength={DELETE_REASON_MIN} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <Field label="Your password" help="Re-enter your password to confirm it is you.">
            <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        </>
      )}
      {!blocked && confirmText && (
        <Field label={`Type ${confirmText} to confirm`}>
          <Input autoComplete="off" spellCheck={false} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
      )}
      {error && <Banner tone="critical">{error}</Banner>}
      <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        {alternative && (
          <Button disabled={busy || altProblem !== null} onClick={() => void run(alternative.onClick)}>
            {alternative.label}
          </Button>
        )}
        {!blocked && (
          <Button variant="critical" icon="trash" loading={busy} loadingLabel="Deleting…" disabled={problem !== null} title={problem ?? undefined} onClick={() => void run(onConfirm)}>
            {actionLabel}
          </Button>
        )}
      </div>
    </div>
  )
}
