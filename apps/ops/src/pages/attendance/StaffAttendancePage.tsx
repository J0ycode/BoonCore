import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useParams, useSearchParams } from 'react-router'
import {
  AttendanceBadge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Page,
  ResponsiveTable,
  dayLabel,
  type AttendanceDay,
  formatHours,
  istTime,
  markedByText,
  monthLabel,
  monthRows,
  shiftMonth,
} from '@boon/ui'
import { attendanceQueryKey, fetchStaffMonth } from '../../lib/attendance.ts'
import { roleLabel } from '../../lib/ops.ts'

const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })
const notes = (d: AttendanceDay) =>
  d.record ? [d.record.note && `Staff: ${d.record.note}`, d.record.reviewNote && `Owner: ${d.record.reviewNote}`].filter(Boolean).join(' · ') : ''
const reviewed = (d: AttendanceDay) =>
  d.record?.reviewedAt ? `${d.record.reviewerName ?? 'Removed user'}, ${dateTime.format(new Date(d.record.reviewedAt))}` : ''

export function StaffAttendancePage() {
  const id = Number(useParams().id)
  const [params, setParams] = useSearchParams()
  const requested = params.get('month') ?? undefined
  const month = useQuery({
    queryKey: [...attendanceQueryKey, 'staff', id, requested],
    queryFn: () => fetchStaffMonth(id, requested),
    enabled: Number.isInteger(id) && id > 0,
    placeholderData: keepPreviousData,
  })
  const data = month.data

  if (!Number.isInteger(id) || id <= 0) {
    return (
      <Page title="Staff attendance" backTo="/attendance/report" backLabel="Report">
        <EmptyState heading="Staff member not found" />
      </Page>
    )
  }

  const days = data ? monthRows(data.month, data.records, data.today, data.joinedOn).filter((d) => d.status !== 'NONE' && d.date <= data.today) : []
  const totals = data?.summary

  return (
    <Page
      title={data ? data.user.name : 'Staff attendance'}
      subtitle={data ? `${roleLabel(data.user.role)} · @${data.user.username}${data.user.active ? '' : ' · inactive'}` : undefined}
      backTo={`/attendance/report${data ? `?month=${data.month}` : ''}`}
      backLabel="Report"
    >
      {month.isPending ? (
        <LoadingState />
      ) : month.isError || !data ? (
        <ErrorState onRetry={() => month.refetch()} />
      ) : (
        <Card
          title={monthLabel(data.month)}
          actions={
            <div className="flex gap-2">
              <Button size="sm" onClick={() => setParams({ month: shiftMonth(data.month, -1) })}>
                Previous month
              </Button>
              <Button size="sm" disabled={data.month >= data.today.slice(0, 7)} onClick={() => setParams({ month: shiftMonth(data.month, 1) })}>
                Next month
              </Button>
            </div>
          }
        >
          {totals && (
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
          )}
          {days.length === 0 ? (
            <EmptyState heading="No days to show for this month" />
          ) : (
            <ResponsiveTable
              label={`Attendance for ${monthLabel(data.month)}`}
              rows={[...days].reverse()}
              rowKey={(d) => d.date}
              columns={[
                { id: 'day', header: 'Day', className: 'whitespace-nowrap', cell: (d) => dayLabel(d.date) },
                { id: 'status', header: 'Status', cell: (d) => <AttendanceBadge status={d.status} /> },
                { id: 'in', header: 'In', cell: (d) => (d.record ? istTime(d.record.checkInAt) : '—') },
                { id: 'out', header: 'Out', cell: (d) => (d.record?.checkOutAt ? istTime(d.record.checkOutAt) : '—') },
                { id: 'hours', header: 'Hours', cell: (d) => (d.record?.checkOutAt ? formatHours(d.record.hours) : '—') },
                { id: 'location', header: 'Location', cell: (d) => d.record?.location.name ?? '' },
                { id: 'marked', header: 'Marked', cell: (d) => <span className="text-ink/70">{d.record ? markedByText(d.record) : ''}</span> },
                { id: 'notes', header: 'Notes', cell: (d) => <span className="text-ink/70">{notes(d)}</span> },
                { id: 'reviewed', header: 'Reviewed', cell: (d) => <span className="text-ink/70">{reviewed(d)}</span> },
              ]}
              card={{
                primary: (d) => dayLabel(d.date),
                secondary: (d) =>
                  d.record
                    ? [
                        `${istTime(d.record.checkInAt)}–${d.record.checkOutAt ? `${istTime(d.record.checkOutAt)} (${formatHours(d.record.hours)})` : '…'}`,
                        d.record.location.name,
                        markedByText(d.record),
                        notes(d),
                        reviewed(d) && `Reviewed by ${reviewed(d)}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : undefined,
                trailing: (d) => <AttendanceBadge status={d.status} />,
              }}
            />
          )}
        </Card>
      )}
    </Page>
  )
}
