import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import {
  PIN_MAX,
  istTime,
  kioskTile,
  pinComplete,
  pinInput,
  pinKeyFromKeyboard,
  type AttendanceRecord,
  type KioskAction,
  type KioskList,
  type KioskPerson,
} from './attendance.ts'
import { checkOutPrompt, checkedOutMessage, useNow } from './AttendanceCheckOut.tsx'
import { Badge } from './Badge.tsx'
import { Button } from './Button.tsx'
import { Dialog } from './Dialog.tsx'
import { Field, Input } from './Form.tsx'
import { Banner, EmptyState, ErrorState, LoadingState } from './States.tsx'

export type KioskMarkInput = { userId: number; action: KioskAction; note: string; pin: string | undefined }

type AttendanceKioskProps = {
  data: KioskList | undefined
  loading: boolean
  loadError: boolean
  onRetry: () => void
  /** Saves one mark. Reject with an Error whose message is safe to show; refreshing the list is the caller's job. */
  onMark: (input: KioskMarkInput) => Promise<AttendanceRecord>
  /** Controls above the grid, e.g. the store app's location picker. */
  toolbar?: ReactNode
}

const PAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'] as const
const padLabel: Record<string, string> = { clear: 'Clear', back: 'Delete' }
const padAria: Record<string, string> = { clear: 'Clear PIN', back: 'Delete last digit' }

/** Numeric keypad with masked dots. Typing digits, Backspace and Delete on a keyboard works too (see the sheet). */
export function PinPad({ value, onChange, disabled }: { value: string; onChange: (pin: string) => void; disabled?: boolean }) {
  return (
    <div>
      <div aria-hidden="true" className="mb-3 flex justify-center gap-3">
        {Array.from({ length: PIN_MAX }, (_, i) => (
          <span key={i} className={`size-3.5 rounded-full border-2 border-night ${i < value.length ? 'bg-night' : 'bg-white'}`} />
        ))}
      </div>
      <p className="sr-only" aria-live="polite">
        {value.length === 0 ? 'No PIN digits entered' : `${value.length} PIN digits entered`}
      </p>
      <div role="group" aria-label="PIN keypad" className="mx-auto grid max-w-72 grid-cols-3 gap-2">
        {PAD_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            disabled={disabled}
            aria-label={padAria[key]}
            onClick={() => onChange(pinInput(value, key))}
            className="min-h-14 rounded-xl border border-line-strong bg-white text-xl font-semibold text-ink shadow-card transition-colors hover:bg-mist active:bg-line/60 disabled:opacity-50"
          >
            {padLabel[key] ?? key}
          </button>
        ))}
      </div>
    </div>
  )
}

function KioskSheet({ person, action, requirePin, onMark, onDone, onCancel }: {
  person: KioskPerson
  action: KioskAction
  requirePin: boolean
  onMark: AttendanceKioskProps['onMark']
  onDone: (message: string) => void
  onCancel: () => void
}) {
  const [note, setNote] = useState('')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const verb = action === 'check-in' ? 'Check in' : 'Check out'
  const now = useNow()
  const noPin = requirePin && !person.hasPin
  const ready = !noPin && (!requirePin || pinComplete(pin))

  const submit = async () => {
    if (!ready || busy) return
    setBusy(true)
    setError(null)
    try {
      const record = await onMark({ userId: person.id, action, note, pin: requirePin ? pin : undefined })
      onDone(action === 'check-in' ? `${person.name} checked in at ${istTime(record.checkInAt)}` : checkedOutMessage(person.name, record))
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not save. Try again.')
      setPin('')
      setBusy(false)
    }
  }

  // Keyboard users can type the PIN anywhere in the sheet except the note field.
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (!requirePin || noPin || e.target instanceof HTMLInputElement) return
    const key = pinKeyFromKeyboard(e.key)
    if (key) {
      e.preventDefault()
      setPin((p) => pinInput(p, key))
    }
  }

  return (
    <form
      className="space-y-4"
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full bg-night text-lg font-semibold text-white">
          {person.initials}
        </span>
        <div>
          <p className="text-lg font-semibold">{person.name}</p>
          <p className="text-sm text-ink/70">{action === 'check-in' ? 'Starting the day' : `In since ${istTime(person.today?.checkInAt ?? '')}`}</p>
        </div>
      </div>
      {action === 'check-out' && <p className="text-lg font-semibold">{checkOutPrompt(person.name, now)}</p>}
      {error && <Banner tone="critical">{error}</Banner>}
      {noPin && (
        <Banner tone="warning">{person.name} has no attendance PIN yet. Ask a developer to set one on the Roles page.</Banner>
      )}
      <Field label="Note (optional)">
        <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {requirePin && !noPin && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{person.name}&rsquo;s PIN</legend>
          <PinPad value={pin} onChange={setPin} disabled={busy} />
        </fieldset>
      )}
      <div className="flex justify-end gap-2">
        <Button size="lg" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" size="lg" variant="primary" disabled={!ready} loading={busy} loadingLabel="Saving…">
          {verb}
        </Button>
      </div>
    </form>
  )
}

/**
 * Shared-device attendance: a grid of name tiles for one location. Tapping a tile opens a sheet to check that person
 * in or out (with their PIN when the owner requires it). Used by the POS and store app Attendance pages.
 */
export function AttendanceKiosk({ data, loading, loadError, onRetry, onMark, toolbar }: AttendanceKioskProps) {
  const [selected, setSelected] = useState<{ id: number; action: KioskAction } | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const person = selected && data ? data.people.find((p) => p.id === selected.id) ?? null : null

  return (
    <div className="space-y-4">
      {toolbar}
      <div role="status" aria-live="polite">
        {toast && <Banner tone="success">{toast}</Banner>}
      </div>
      {loading ? (
        <LoadingState label="Loading staff…" />
      ) : loadError || !data ? (
        <ErrorState onRetry={onRetry} />
      ) : data.people.length === 0 ? (
        <EmptyState heading="No one to mark here" icon="check">
          No active staff work at {data.location.name}. Assign staff to this shop on the Roles page in Ops.
        </EmptyState>
      ) : (
        <section aria-labelledby="kiosk-heading">
          <h2 id="kiosk-heading" className="mb-3 text-base font-semibold">
            Mark attendance for… <span className="font-normal text-ink/70">at {data.location.name}</span>
          </h2>
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
            {data.people.map((p) => {
              const tile = kioskTile(p.today)
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    disabled={!tile.action}
                    aria-label={tile.action === 'check-out' ? `${p.name}, ${tile.label}. Check out` : undefined}
                    onClick={() => tile.action && setSelected({ id: p.id, action: tile.action })}
                    className="flex min-h-24 w-full items-center gap-3 rounded-xl border border-line bg-white p-3 text-left shadow-card transition-colors hover:bg-mist active:bg-line/60 disabled:cursor-default disabled:bg-mist/60 disabled:hover:bg-mist/60"
                  >
                    <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full bg-night text-lg font-semibold text-white">
                      {p.initials}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-semibold">{p.name}</span>
                      <span className="mt-1 block">
                        <Badge tone={tile.tone}>{tile.label}</Badge>
                      </span>
                      {tile.action === 'check-out' && (
                        <span className="mt-2 flex min-h-11 items-center justify-center rounded-lg bg-night px-3 text-sm font-semibold text-white">
                          Check out
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      <Dialog
        open={!!person && !!selected}
        title={selected?.action === 'check-out' ? 'Check out' : 'Check in'}
        onClose={() => setSelected(null)}
      >
        {person && selected && data && (
          <KioskSheet
            key={`${person.id}-${selected.action}`}
            person={person}
            action={selected.action}
            requirePin={data.requirePin}
            onMark={onMark}
            onCancel={() => setSelected(null)}
            onDone={(message) => {
              setSelected(null)
              setToast(message)
            }}
          />
        )}
      </Dialog>
    </div>
  )
}
