import { useQuery } from '@tanstack/react-query'
import { Card, ErrorState, LoadingState, Page, TableEmptyRow, TableScroll } from '@boon/ui'
import { useDevRequest } from '../api.tsx'
import { devKeys, fetchApiReport, formatMs, formatPct } from '../dev.ts'
import { AppPicker, LineChart, RangePicker, Stat, tdClass, theadClass, thClass, trClass, useAppFilter, useRange } from '../shared.tsx'

export function DevApiPage() {
  const req = useDevRequest()
  const [range, setRange] = useRange()
  const [app, setApp] = useAppFilter()
  const report = useQuery({ queryKey: devKeys.api(range, app), queryFn: () => fetchApiReport(req, range, app) })

  return (
    <Page title="API performance" subtitle="Server-side latency per route and calling system, recorded every minute. p95 across minutes is approximate.">
      <div className="space-y-6">
        <AppPicker value={app} onChange={setApp} />
        <RangePicker value={range} onChange={setRange} />
        {report.isPending ? (
          <Card><LoadingState label="Loading API metrics…" /></Card>
        ) : report.isError ? (
          <Card><ErrorState onRetry={() => report.refetch()} /></Card>
        ) : (
          <>
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Requests" value={report.data.totals.requests.toLocaleString('en-IN')} />
              <Stat label="p95 latency" value={formatMs(report.data.totals.p95Ms)} />
              <Stat label="5xx errors" value={report.data.totals.errors5xx} tone={report.data.totals.errors5xx > 0 ? 'critical' : undefined} />
              <Stat label="4xx responses" value={report.data.totals.errors4xx} />
            </dl>
            <Card title="Latency over time" flush>
              <LineChart
                title={`API p95 latency per ${report.data.bucket}`}
                times={report.data.trend.map((p) => p.t)}
                bucket={report.data.bucket}
                series={[{ label: 'p95', color: 'var(--color-indigo)', values: report.data.trend.map((p) => p.p95Ms) }]}
                format={formatMs}
              />
            </Card>
            <Card title="Throughput and errors" flush>
              <LineChart
                title={`API requests and 5xx errors per ${report.data.bucket}`}
                times={report.data.trend.map((p) => p.t)}
                bucket={report.data.bucket}
                series={[
                  { label: 'Requests', color: 'var(--color-sky)', values: report.data.trend.map((p) => p.requests) },
                  { label: '5xx errors', color: 'var(--color-berry)', values: report.data.trend.map((p) => p.errors5xx) },
                ]}
                format={(v) => (v === null ? '—' : v.toLocaleString('en-IN'))}
              />
            </Card>
            <Card title="Slowest routes (by p95)" flush>
              <TableScroll label="API routes">
                <table className="w-full text-left text-sm">
                  <thead className={theadClass}>
                    <tr>
                      <th scope="col" className={thClass}>Route</th>
                      <th scope="col" className={`${thClass} text-right`}>Requests</th>
                      <th scope="col" className={`${thClass} text-right`}>p95</th>
                      <th scope="col" className={`${thClass} text-right`}>p99</th>
                      <th scope="col" className={`${thClass} text-right`}>Average</th>
                      <th scope="col" className={`${thClass} text-right`}>Max</th>
                      <th scope="col" className={`${thClass} text-right`}>5xx rate</th>
                      <th scope="col" className={`${thClass} text-right`}>4xx</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.data.routes.length === 0 ? (
                      <TableEmptyRow columns={8}>No requests recorded in this range yet.</TableEmptyRow>
                    ) : (
                      report.data.routes.map((r) => (
                        <tr key={`${r.method} ${r.route}`} className={trClass}>
                          <th scope="row" className={`${tdClass} font-mono text-xs font-normal`}>
                            {r.method} {r.route}
                          </th>
                          <td className={`${tdClass} text-right`}>{r.requests.toLocaleString('en-IN')}</td>
                          <td className={`${tdClass} text-right`}>{formatMs(r.p95Ms)}</td>
                          <td className={`${tdClass} text-right`}>{formatMs(r.p99Ms)}</td>
                          <td className={`${tdClass} text-right`}>{formatMs(r.avgMs)}</td>
                          <td className={`${tdClass} text-right`}>{formatMs(r.maxMs)}</td>
                          <td className={`${tdClass} text-right ${r.errors5xx > 0 ? 'text-critical' : ''}`}>{formatPct(r.errorRatePct)}</td>
                          <td className={`${tdClass} text-right`}>{r.errors4xx}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </TableScroll>
            </Card>
          </>
        )}
      </div>
    </Page>
  )
}
