import { useQuery } from '@tanstack/react-query'
import { Card, ErrorState, Page, SkeletonRows, TableEmptyRow, TableScroll } from '@boon/ui'
import { useDevRequest } from '../api.tsx'
import { appLabels, devKeys, fetchDevErrors, formatDateTime } from '../dev.ts'
import { AppPicker, RangePicker, tdClass, theadClass, thClass, trClass, useAppFilter, useRange } from '../shared.tsx'

export function DevErrorsPage() {
  const req = useDevRequest()
  const [range, setRange] = useRange()
  const [app, setApp] = useAppFilter()
  const errors = useQuery({ queryKey: devKeys.errors(range, app), queryFn: () => fetchDevErrors(req, range, app) })

  return (
    <Page title="Server errors" subtitle="Recent 5xx responses (newest 200, kept 7 days). Request bodies are never stored.">
      <div className="space-y-6">
        <AppPicker value={app} onChange={setApp} />
        <RangePicker value={range} onChange={setRange} />
        {errors.isError ? (
          <Card><ErrorState onRetry={() => errors.refetch()} /></Card>
        ) : (
          <Card flush>
            <TableScroll label="Server errors">
              <table className="w-full text-left text-sm">
                <thead className={theadClass}>
                  <tr>
                    <th scope="col" className={thClass}>Time</th>
                    <th scope="col" className={thClass}>System</th>
                    <th scope="col" className={thClass}>Route</th>
                    <th scope="col" className={`${thClass} text-right`}>Status</th>
                    <th scope="col" className={thClass}>Message</th>
                  </tr>
                </thead>
                <tbody>
                  {errors.isPending ? (
                    <SkeletonRows columns={5} />
                  ) : errors.data.length === 0 ? (
                    <TableEmptyRow columns={5}>No server errors in this range.</TableEmptyRow>
                  ) : (
                    errors.data.map((e) => (
                      <tr key={e.id} className={trClass}>
                        <td className={`${tdClass} whitespace-nowrap`}>{formatDateTime(e.createdAt)}</td>
                        <td className={tdClass}>{appLabels[e.app]}</td>
                        <td className={`${tdClass} font-mono text-xs`}>{e.method} {e.route}</td>
                        <td className={`${tdClass} text-right text-critical`}>{e.status}</td>
                        <td className={`${tdClass} break-words`}>{e.message}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </TableScroll>
          </Card>
        )}
      </div>
    </Page>
  )
}
