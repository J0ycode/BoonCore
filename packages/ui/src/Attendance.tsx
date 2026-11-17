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
  type AttendanceDay,
  type DayStatus,
  type MyAttendance,
} from './attendance.ts'
import { CheckOutConfirm, useNow } from './AttendanceCheckOut.tsx'
import { Badge, type BadgeTone } from './Badge.tsx'
import { Button } from './Button.tsx'
import { Card } from './Card.tsx'
import { Field, Input, Select } from './Form.tsx'
import { Banner, ErrorState, LoadingState } from './States.tsx'
import { ResponsiveTable } from './DataTable.tsx'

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

const whereNote = (d: AttendanceDay) => (d.record ? [d.record.location.name, d.record.reviewNote].filter(Boolean).join(' · ') : '')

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
          <ResponsiveTable
            label={`Attendance for ${monthLabel(data.month)}`}
            rows={shown}
            rowKey={(d) => d.date}
            columns={[
              { id: 'day', header: 'Day', cell: (d) => <span className="whitespace-nowrap">{dayLabel(d.date)}</span> },
              { id: 'status', header: 'Status', cell: (d) => <AttendanceBadge status={d.status} /> },
              { id: 'in', header: 'In', cell: (d) => (d.record ? istTime(d.record.checkInAt) : '—') },
              { id: 'out', header: 'Out', cell: (d) => (d.record?.checkOutAt ? istTime(d.record.checkOutAt) : '—') },
              { id: 'hours', header: 'Hours', cell: (d) => (d.record?.checkOutAt ? formatHours(d.record.hours) : '—') },
              { id: 'where', header: 'Where / note', cell: (d) => <span className="text-ink/70">{whereNote(d)}</span> },
            ]}
            card={{
              primary: (d) => dayLabel(d.date),
              secondary: (d) =>
                d.record
                  ? [`${istTime(d.record.checkInAt)}–${d.record.checkOutAt ? istTime(d.record.checkOutAt) : '…'}`, d.record.checkOutAt ? formatHours(d.record.hours) : '', whereNote(d)]
                      .filter(Boolean)
                      .join(' · ')
                  : undefined,
              trailing: (d) => <AttendanceBadge status={d.status} />,
            }}
          />
        )}
        <p className="mt-3 text-xs text-ink/60">Weekly offs and holidays are not tracked, so a past day without a check-in shows as absent.</p>
      </Card>
    </div>
  )
}
