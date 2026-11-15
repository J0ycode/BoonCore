import { useState } from 'react'
import {
  dayLabel,
  elapsedHours,
  formatHours,
  istTime,
  monthLabel,
  monthRows,
  monthTotals,
  shiftMonth,
  statusText,
  type DayStatus,
  type MyAttendance,
} from './attendance.ts'
import { CheckOutConfirm, useNow } from './AttendanceCheckOut.tsx'
import { Badge, type BadgeTone } from './Badge.tsx'
import { Button } from './Button.tsx'
import { Card } from './Card.tsx'
import { Field, Input, Select } from './Form.tsx'
import { Banner, ErrorState, LoadingState } from './States.tsx'
import { TableScroll } from './Table.tsx'

const tones: Record<DayStatus, BadgeTone> = {
  APPROVED: 'success',
  PENDING: 'attention',
  REJECTED: 'critical',
  ABSENT: 'neutral',
  UPCOMING: 'neutral',
  NONE: 'neutral',
}

export function AttendanceBadge({ status }: { status: DayStatus }) {
  return statusText[status] ? <Badge tone={tones[status]}>{statusText[status]}</Badge> : null
}

type AttendancePortalProps = {
  month: string
  onMonthChange: (month: string) => void
  data: MyAttendance | undefined
  loading: boolean
  loadError: boolean
  onRetry: () => void
  onCheckIn: (locationId: number, note: string) => void
  onCheckOut: (note: string) => void
  /** True while a check-in or check-out request is in flight. */
  busy: boolean
  /** Message from a failed check-in or check-out. */
  actionError: string | null
  /** The signed-in person's name, for the check-out confirm ("Check out Priya at 6:03 pm?"). */
  name?: string
}

/** The staff member's own attendance: today's check-in/out and a month of days with totals. Used by the POS and store app. */
export function AttendancePortal(props: AttendancePortalProps) {
  const { month, onMonthChange, data, loading, loadError, onRetry, busy, actionError, name } = props
  const [locationChoice, setLocationChoice] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [confirming, setConfirming] = useState(false)
  const now = useNow()

  if (loading) return <LoadingState label="Loading attendance…" />
  if (loadError || !data) return <ErrorState onRetry={onRetry} />

  const currentMonth = data.today.slice(0, 7)
  const days = monthRows(data.month, data.records, data.today, data.joinedOn)
  const totals = monthTotals(days)
  const shown = days.filter((d) => d.status !== 'NONE' && d.date <= data.today).reverse()
  const today = month === currentMonth ? days.find((d) => d.date === data.today)?.record ?? null : null
  const locationId = locationChoice ?? data.locations[0]?.id ?? null

  return (
    <div className="space-y-4">
      {month === currentMonth && (
        <Card title="Today" subtitle={dayLabel(data.today)}>
          {actionError && (
            <div className="mb-3">
              <Banner tone="critical">{actionError}</Banner>
            </div>
          )}
          {!today ? (
            data.locations.length === 0 ? (
              <p className="text-sm text-ink/70">You have no shop to mark attendance at. Ask the owner to assign one.</p>
            ) : (
              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (locationId) props.onCheckIn(locationId, note)
                }}
              >
                <Field label="Location">
                  <Select value={locationId ?? ''} onChange={(e) => setLocationChoice(Number(e.target.value))}>
                    {data.locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Note (optional)">
                  <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
                </Field>
                <Button type="submit" variant="primary" loading={busy} loadingLabel="Checking in…">
                  Check in
                </Button>
              </form>
            )
          ) : (
            <div className="space-y-3">
              {today.checkOutAt && (
                <Banner tone="success">
                  Checked out at {istTime(today.checkOutAt)} · {formatHours(today.hours)} worked. The owner approves the day.
                </Banner>
              )}
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <AttendanceBadge status={today.status} />
                <span>
                  In {istTime(today.checkInAt)} at {today.location.name}
                  {today.checkOutAt && ` · Out ${istTime(today.checkOutAt)} · ${formatHours(today.hours)}`}
                  {!today.checkOutAt && ` · ${formatHours(elapsedHours(today.checkInAt, now))} so far`}
                </span>
              </div>
              {!today.checkOutAt && today.status === 'PENDING' && (
                <>
                  <Field label="Note (optional)">
                    <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
                  </Field>
                  <Button size="lg" variant="primary" icon="check" className="w-full sm:w-auto" loading={busy} loadingLabel="Checking out…" onClick={() => setConfirming(true)}>
                    Check out now
                  </Button>
                  <CheckOutConfirm
                    open={confirming}
                    name={name ?? 'yourself'}
                    checkInAt={today.checkInAt}
                    busy={busy}
                    error={null}
                    onConfirm={() => {
                      setConfirming(false)
                      props.onCheckOut(note)
                    }}
                    onCancel={() => setConfirming(false)}
                  />
                </>
              )}
            </div>
          )}
        </Card>
      )}

      <Card
        title={monthLabel(data.month)}
        actions={
          <div className="flex gap-2">
            <Button size="sm" onClick={() => onMonthChange(shiftMonth(month, -1))}>
              Previous month
            </Button>
            <Button size="sm" disabled={month >= currentMonth} onClick={() => onMonthChange(shiftMonth(month, 1))}>
              Next month
            </Button>
          </div>
        }
      >
        <dl className="mb-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
          {(
            [
              ['Present', totals.present],
              ['Pending', totals.pending],
              ['Rejected', totals.rejected],
              ['Absent', totals.absent],
              ['Hours (approved)', formatHours(totals.hours)],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="rounded-lg border border-line p-2">
              <dt className="text-ink/70">{label}</dt>
              <dd className="text-lg font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
        {shown.length === 0 ? (
          <p className="text-sm text-ink/70">No days to show for this month yet.</p>
        ) : (
          <TableScroll label={`Attendance for ${monthLabel(data.month)}`}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-ink/70">
                  <th scope="col" className="py-2 pr-3 font-medium">Day</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Status</th>
                  <th scope="col" className="py-2 pr-3 font-medium">In</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Out</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Hours</th>
                  <th scope="col" className="py-2 font-medium">Where / note</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((d) => (
                  <tr key={d.date} className="border-t border-line">
                    <td className="py-2 pr-3 whitespace-nowrap">{dayLabel(d.date)}</td>
                    <td className="py-2 pr-3">
                      <AttendanceBadge status={d.status} />
                    </td>
                    <td className="py-2 pr-3">{d.record ? istTime(d.record.checkInAt) : '—'}</td>
                    <td className="py-2 pr-3">{d.record?.checkOutAt ? istTime(d.record.checkOutAt) : '—'}</td>
                    <td className="py-2 pr-3">{d.record?.checkOutAt ? formatHours(d.record.hours) : '—'}</td>
                    <td className="py-2 text-ink/70">
                      {d.record && [d.record.location.name, d.record.reviewNote].filter(Boolean).join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
        <p className="mt-3 text-xs text-ink/60">Weekly offs and holidays are not tracked, so a past day without a check-in shows as absent.</p>
      </Card>
    </div>
  )
}
