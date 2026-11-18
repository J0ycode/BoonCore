import { useEffect, useState } from 'react'
import { elapsedHours, formatHours, istTime, istTime12, type AttendanceRecord } from './attendance.ts'
import { Button } from './Button.tsx'
import { Dialog } from './Dialog.tsx'
import { Banner } from './States.tsx'

/** The current time in ms, refreshed every `everyMs` so elapsed hours and confirm prompts stay current. */
export function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), everyMs)
    return () => window.clearInterval(timer)
  }, [everyMs])
  return now
}

/** "Check out Priya at 6:03 pm?" */
export const checkOutPrompt = (name: string, nowMs: number) => `Check out ${name} at ${istTime12(new Date(nowMs).toISOString())}?`

/** "Priya checked out at 18:03 · 9h 2m worked" */
export const checkedOutMessage = (name: string, record: Pick<AttendanceRecord, 'checkInAt' | 'checkOutAt' | 'hours'>) =>
  `${name} checked out at ${istTime(record.checkOutAt ?? record.checkInAt)} · ${formatHours(record.hours)} worked`

/** Confirm step before a check-out, so a stray tap does not end someone's day. */
export function CheckOutConfirm({ open, name, checkInAt, busy, error, onConfirm, onCancel }: {
  open: boolean
  name: string
  checkInAt: string
  busy: boolean
  error: string | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const now = useNow()
  return (
    <Dialog open={open} title="Check out" onClose={onCancel}>
      <div className="space-y-4">
        <p className="text-lg font-semibold">{checkOutPrompt(name, now)}</p>
        <p className="text-sm text-ink/70">
          In since {istTime(checkInAt)} · {formatHours(elapsedHours(checkInAt, now))} so far
        </p>
        {error && <Banner tone="critical">{error}</Banner>}
        <div className="flex justify-end gap-2">
          <Button size="lg" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button size="lg" variant="primary" icon="check" onClick={onConfirm} loading={busy} loadingLabel="Checking out…">
            Check out
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

const toneClass = {
  dark: 'border-white/30 bg-white/10 text-white hover:bg-white/20 focus-visible:outline-white',
  light: 'border-line-strong bg-surface text-ink shadow-card hover:bg-mist focus-visible:outline-indigo',
} as const

/**
 * Header control for the signed-in staff member: "Checked in since 09:12 · Check out", with a confirm step and a
 * success message. Renders nothing while not checked in. `onCheckOut` rejects with an Error whose message is safe to show.
 */
export function ShiftControl({ name, shift, onCheckOut, tone = 'light' }: {
  name: string
  /** Today's open record (see openShift), or null. */
  shift: AttendanceRecord | null
  onCheckOut: () => Promise<AttendanceRecord>
  tone?: keyof typeof toneClass
}) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  useEffect(() => {
    if (!done) return
    const timer = window.setTimeout(() => setDone(null), 6000)
    return () => window.clearTimeout(timer)
  }, [done])

  const confirm = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const record = await onCheckOut()
      setConfirming(false)
      setDone(checkedOutMessage(name, record))
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not save. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <span role="status" aria-live="polite" className={done ? 'text-sm font-medium' : 'sr-only'}>
        {done}
      </span>
      {shift && (
        <>
          <button
            type="button"
            onClick={() => {
              setError(null)
              setConfirming(true)
            }}
            aria-label={`Checked in since ${istTime(shift.checkInAt)}. Check out`}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 ${toneClass[tone]}`}
          >
            <span aria-hidden="true" className="size-2.5 rounded-full bg-leaf" />
            <span className="hidden sm:inline">Checked in since {istTime(shift.checkInAt)} ·</span>
            <span className="font-semibold">Check out</span>
          </button>
          <CheckOutConfirm
            open={confirming}
            name={name}
            checkInAt={shift.checkInAt}
            busy={busy}
            error={error}
            onConfirm={() => void confirm()}
            onCancel={() => setConfirming(false)}
          />
        </>
      )}
    </>
  )
}
