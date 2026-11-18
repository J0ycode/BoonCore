import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { Button, Card, DataList, EmptyState, ErrorState, Field, LoadingState, Page, Select, TableScroll, breakpoints, formatHours, markedByText, monthLabel, shiftMonth, useIsBelow } from '@boon/ui'
import { downloadCsv, nextParams } from '../../components/shared.tsx'
import { attendanceQueryKey, cellSymbol, fetchAttendanceReport, reportCsvRows, reportTotals, type ReportFilters } from '../../lib/attendance.ts'
import { fetchLocations, locationsQueryKey, roleLabel } from '../../lib/ops.ts'

const cellTone = { APPROVED: 'text-success', PENDING: 'text-attention', REJECTED: 'text-critical' } as const
const cellName = { APPROVED: 'approved', PENDING: 'pending', REJECTED: 'rejected' } as const

export function AttendanceReportPage() {
  const [params, setParams] = useSearchParams()
  const phone = useIsBelow(breakpoints.cards)
  const role = params.get('role')
  const filters: ReportFilters = {
    month: params.get('month') ?? undefined,
    locationId: Number(params.get('locationId')) || undefined,
    role: role === 'STAFF' || role === 'STORE_STAFF' ? role : undefined,
  }
  const locations = useQuery({ queryKey: locationsQueryKey, queryFn: fetchLocations })
  const report = useQuery({
    queryKey: [...attendanceQueryKey, 'report', filters],
    queryFn: () => fetchAttendanceReport(filters),
    placeholderData: keepPreviousData,
  })
  const data = report.data
  const month = data?.month ?? filters.month
  const totals = data ? reportTotals(data.staff) : null

  return (
    <Page
      title="Attendance report"
      subtitle="✓ approved · ? pending · ✗ rejected · blank: no check-in · k: marked by a colleague at a kiosk (hover for who). Weekly offs and holidays are not tracked, so they count as absent."
      backTo="/attendance"
      backLabel="Approvals"
      actions={data ? [{ label: 'Export CSV', icon: 'download', onSelect: () => downloadCsv(`attendance-${data.month}.csv`, reportCsvRows(data)) }] : []}
    >
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          {month && (
            <div className="flex w-full items-center justify-between gap-2 sm:w-auto">
              <Button size="sm" onClick={() => setParams(nextParams(params, { month: shiftMonth(month, -1) }))}>
                Previous month
              </Button>
              <span className="min-w-0 text-center font-medium sm:min-w-36" aria-live="polite">{monthLabel(month)}</span>
              <Button
                size="sm"
                disabled={!!data && month >= data.today.slice(0, 7)}
                onClick={() => setParams(nextParams(params, { month: shiftMonth(month, 1) }))}
              >
                Next month
              </Button>
            </div>
          )}
          <Field label="Shop">
            <Select value={filters.locationId ?? ''} onChange={(e) => setParams(nextParams(params, { locationId: e.target.value || undefined }))}>
              <option value="">All locations</option>
              {(locations.data ?? [])
                .filter((l) => l.type !== 'ONLINE')
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Role">
            <Select value={filters.role ?? ''} onChange={(e) => setParams(nextParams(params, { role: e.target.value || undefined }))}>
              <option value="">Shop and store staff</option>
              <option value="STAFF">{roleLabel('STAFF')}</option>
              <option value="STORE_STAFF">{roleLabel('STORE_STAFF')}</option>
            </Select>
          </Field>
        </div>
      </Card>

      <Card flush>
        {report.isPending ? (
          <LoadingState />
        ) : report.isError || !data ? (
          <ErrorState onRetry={() => report.refetch()} />
        ) : data.staff.length === 0 ? (
          <EmptyState heading="No staff match these filters" />
        ) : phone ? (
          // The day-by-day grid is 31 columns wide; phones get one summary card per person, linking to their month.
          <DataList
            label={`Attendance for ${monthLabel(data.month)}`}
            rows={data.staff}
            rowKey={(s) => s.id}
            rowHref={(s) => `/attendance/staff/${s.id}?month=${data.month}`}
            card={{
              primary: (s) => s.name,
              secondary: (s) => `${roleLabel(s.role)}${s.active ? '' : ' · inactive'} · ${s.summary.pending} pending · ${s.summary.absent} absent`,
              trailing: (s) => (
                <>
                  <span className="font-medium">{s.summary.present} present</span>
                  <span className="text-[13px] text-muted">{formatHours(s.summary.hours)}</span>
                </>
              ),
            }}
          />
        ) : (
          <TableScroll label={`Attendance for ${monthLabel(data.month)}`}>
            <table className="w-full text-center text-sm">
              <thead className="border-b border-line text-ink/60">
                <tr>
                  <th scope="col" className="sticky left-0 bg-surface px-3 py-2 text-left font-medium">Staff</th>
                  {data.days.map((d) => (
                    <th key={d} scope="col" className="px-1 py-2 font-medium tabular-nums">{Number(d.slice(8))}</th>
                  ))}
                  <th scope="col" className="px-3 py-2 font-medium">Present</th>
                  <th scope="col" className="px-3 py-2 font-medium">Pending</th>
                  <th scope="col" className="px-3 py-2 font-medium">Absent</th>
                  <th scope="col" className="px-3 py-2 font-medium">Hours</th>
                </tr>
              </thead>
              <tbody>
                {data.staff.map((s) => (
                  <tr key={s.id} className="border-b border-ink/5 last:border-0">
                    <th scope="row" className="sticky left-0 bg-surface px-3 py-2 text-left font-normal whitespace-nowrap">
                      <Link to={`/attendance/staff/${s.id}?month=${data.month}`} className="text-indigo hover:underline">
                        {s.name}
                      </Link>
                      <span className="block text-xs text-ink/60">{roleLabel(s.role)}{s.active ? '' : ' · inactive'}</span>
                    </th>
                    {data.days.map((d) => {
                      const status = s.cells[d]
                      const marked = status && (d in s.kiosk ? markedByText({ markedVia: 'kiosk', markedByName: s.kiosk[d] }) : 'Self')
                      return (
                        <td key={d} title={marked || undefined} className={`px-1 py-2 ${status ? cellTone[status] : ''}`}>
                          <span aria-hidden="true">
                            {cellSymbol(status)}
                            {d in s.kiosk && <sup className="ml-px text-[10px]">k</sup>}
                          </span>
                          {status && <span className="sr-only">{`Day ${Number(d.slice(8))} ${cellName[status]}, ${marked}`}</span>}
                        </td>
                      )
                    })}
                    <td className="px-3 py-2 font-medium">{s.summary.present}</td>
                    <td className="px-3 py-2">{s.summary.pending}</td>
                    <td className="px-3 py-2">{s.summary.absent}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{formatHours(s.summary.hours)}</td>
                  </tr>
                ))}
              </tbody>
              {totals && (
                <tfoot className="border-t border-line font-medium">
                  <tr>
                    <th scope="row" className="sticky left-0 bg-surface px-3 py-2 text-left">Total</th>
                    <td colSpan={data.days.length} />
                    <td className="px-3 py-2">{totals.present}</td>
                    <td className="px-3 py-2">{totals.pending}</td>
                    <td className="px-3 py-2">{totals.absent}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{formatHours(totals.hours)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </TableScroll>
        )}
      </Card>
    </Page>
  )
}
