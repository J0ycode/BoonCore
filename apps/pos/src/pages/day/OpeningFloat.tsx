import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Banner, Button } from '@boon/ui'
import { formatPaise, parseRupees } from '../../lib/format.ts'
import { errorMessage, fieldClass } from '../../lib/forms.ts'
import { fetchOpeningSuggestion, formatIst, openDay, type DayOpen, type DayReport, type OpenInput } from '../../lib/pos.ts'

const dayLabel = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' })
/** "2026-11-14" → "Sat, 14 Nov". */
export const formatDay = (ymd: string) => dayLabel.format(new Date(`${ymd}T12:00:00+05:30`))

export const floatSourceText = (o: DayOpen) =>
  o.floatSource === 'CARRIED' && o.carriedFromDay
    ? `carried from ${formatDay(o.carriedFromDay)}`
    : o.overrideReason
      ? `changed by hand: ${o.overrideReason}`
      : 'entered by hand'

/**
 * The day's opening float. Offers the last closed day's counted cash ("carried") with Accept / Change; Change and a first
 * day ever take an amount, and a reason whenever the amount differs from the carry-over.
 */
export function OpeningFloat({
  shopId,
  day,
  opened,
  onSaved,
  compact = false,
}: {
  shopId: number
  day: string
  opened: DayOpen | null
  onSaved: (d: DayReport) => void
  compact?: boolean
}) {
  const queryClient = useQueryClient()
  const key = ['pos', 'opening', shopId, day]
  const state = useQuery({ queryKey: key, queryFn: () => fetchOpeningSuggestion(shopId, day) })
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(opened ? String(opened.openingFloat / 100) : '')
  const [reason, setReason] = useState('')
  const save = useMutation({
    mutationFn: (input: OpenInput) => openDay(shopId, day, input),
    onSuccess: (d) => {
      setEditing(false)
      queryClient.invalidateQueries({ queryKey: key })
      onSaved(d)
    },
  })

  if (state.isPending) return <p className="text-sm text-ink/70">Checking the last closed day…</p>
  if (state.isError) {
    return (
      <Banner title="Could not load the opening float">
        {errorMessage(state.error)}{' '}
        <button type="button" onClick={() => state.refetch()} className="font-semibold underline">
          Try again
        </button>
      </Banner>
    )
  }

  const suggestion = state.data.suggestion
  const amount = parseRupees(text)
  const differs = !!suggestion && amount !== null && amount !== suggestion.amount
  const reasonMissing = differs && reason.trim().length < 3
  const showForm = editing || !suggestion || (!!opened && !compact)

  return (
    <div className="space-y-2 text-sm">
      {opened && (
        <p>
          Float {formatPaise(opened.openingFloat)}, {floatSourceText(opened)}. Entered by {opened.openedByName} at {formatIst(opened.openedAt)}.
          {!compact && ' You can correct it until the day closes at midnight.'}
        </p>
      )}
      {!opened && suggestion && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="flex-1">
            Opening float <strong className="tabular-nums">{formatPaise(suggestion.amount)}</strong> carried from {formatDay(suggestion.fromDay)}
            {suggestion.counted ? ' (cash counted in the last tally)' : ' (expected cash; no cash count was saved that day)'}.
          </p>
          <Button variant="primary" onClick={() => save.mutate({ floatSource: 'CARRIED' })} loading={save.isPending && !editing} className="min-h-11">
            Accept
          </Button>
          {!editing && (
            <Button onClick={() => setEditing(true)} className="min-h-11">
              Change
            </Button>
          )}
        </div>
      )}
      {!opened && !suggestion && <p>No earlier closed day at this shop. Count the drawer and enter the opening float.</p>}
      {showForm && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (amount === null || reasonMissing) return
            save.mutate({ floatSource: 'MANUAL', openingFloat: amount, overrideReason: differs ? reason.trim() : undefined })
          }}
          className="space-y-2"
        >
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-32 flex-1">
              <span className="mb-1 block font-medium">Float (₹)</span>
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                inputMode="decimal"
                aria-invalid={text !== '' && amount === null}
                className={`${fieldClass} h-11 w-full text-base`}
              />
            </label>
            {differs && (
              <label className="min-w-48 flex-[2]">
                <span className="mb-1 block font-medium">Reason for changing the carried float</span>
                <input
                  value={reason}
                  maxLength={300}
                  onChange={(e) => setReason(e.target.value)}
                  aria-invalid={reasonMissing}
                  required
                  className={`${fieldClass} h-11 w-full text-base`}
                />
              </label>
            )}
            <Button type="submit" variant="primary" disabled={amount === null || reasonMissing} loading={save.isPending && showForm} className="min-h-11">
              {opened ? 'Update float' : 'Save float'}
            </Button>
            {editing && (
              <Button onClick={() => setEditing(false)} className="min-h-11">
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}
      {save.isError && <Banner>{errorMessage(save.error)}</Banner>}
    </div>
  )
}
