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
  TableScroll,
  dayLabel,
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
            <TableScroll label={`Attendance for ${monthLabel(data.month)}`}>
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line text-ink/60">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Day</th>
                    <th scope="col" className="px-3 py-2 font-medium">Status</th>
                    <th scope="col" className="px-3 py-2 font-medium">In</th>
                    <th scope="col" className="px-3 py-2 font-medium">Out</th>
                    <th scope="col" className="px-3 py-2 font-medium">Hours</th>
                    <th scope="col" className="px-3 py-2 font-medium">Location</th>
                    <th scope="col" className="px-3 py-2 font-medium">Marked</th>
                    <th scope="col" className="px-3 py-2 font-medium">Notes</th>
                    <th scope="col" className="px-3 py-2 font-medium">Reviewed</th>
                  </tr>
                </thead>
                <tbody>
                  {[...days].reverse().map((d) => (
                    <tr key={d.date} className="border-b border-ink/5 last:border-0">
                      <td className="whitespace-nowrap px-3 py-2">{dayLabel(d.date)}</td>
                      <td className="px-3 py-2">
                        <AttendanceBadge status={d.status} />
                      </td>
                      <td className="px-3 py-2">{d.record ? istTime(d.record.checkInAt) : '—'}</td>
                      <td className="px-3 py-2">{d.record?.checkOutAt ? istTime(d.record.checkOutAt) : '—'}</td>
                      <td className="px-3 py-2">{d.record?.checkOutAt ? formatHours(d.record.hours) : '—'}</td>
                      <td className="px-3 py-2">{d.record?.location.name ?? ''}</td>
                      <td className="px-3 py-2 text-ink/70">{d.record ? markedByText(d.record) : ''}</td>
                      <td className="px-3 py-2 text-ink/70">
                        {d.record && [d.record.note && `Staff: ${d.record.note}`, d.record.reviewNote && `Owner: ${d.record.reviewNote}`].filter(Boolean).join(' · ')}
                      </td>
                      <td className="px-3 py-2 text-ink/70">
                        {d.record?.reviewedAt ? `${d.record.reviewerName ?? 'Removed user'}, ${dateTime.format(new Date(d.record.reviewedAt))}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          )}
        </Card>
      )}
    </Page>
  )
}
