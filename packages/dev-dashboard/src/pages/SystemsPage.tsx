import { useQuery } from '@tanstack/react-query'
import { Card, ErrorState, Page, SkeletonRows, TableScroll } from '@boon/ui'
import { useDevRequest } from '../api.tsx'
import { appLabels, devKeys, fetchSystems, formatMetric, formatMs, formatPct, METRICS, rate, ratingLabel } from '../dev.ts'
import { RangePicker, tdClass, theadClass, thClass, trClass, useRange } from '../shared.tsx'

const ratingText = { good: 'text-success', 'needs-improvement': 'text-warning', poor: 'text-critical' } as const

/** The five systems side by side. "Other" is API traffic from none of them (direct API calls, scripts). */
export function DevSystemsPage() {
  const req = useDevRequest()
  const [range, setRange] = useRange()
  const systems = useQuery({ queryKey: devKeys.apps(range), queryFn: () => fetchSystems(req, range) })

  return (
    <Page title="Systems" subtitle="API load and real-user page speed for each system. Web Vitals are p75; API p95 across minutes is approximate.">
      <div className="space-y-6">
        <RangePicker value={range} onChange={setRange} />
        {systems.isError ? (
          <Card><ErrorState onRetry={() => systems.refetch()} /></Card>
        ) : (
          <Card flush>
            <TableScroll label="Systems compared">
              <table className="w-full text-left text-sm">
                <thead className={theadClass}>
                  <tr>
                    <th scope="col" className={thClass}>System</th>
                    <th scope="col" className={`${thClass} text-right`}>API requests</th>
                    <th scope="col" className={`${thClass} text-right`}>API p95</th>
                    <th scope="col" className={`${thClass} text-right`}>5xx rate</th>
                    <th scope="col" className={`${thClass} text-right`}>Vitals samples</th>
                    {METRICS.map((m) => <th key={m} scope="col" className={`${thClass} text-right`}>{m} p75</th>)}
                  </tr>
                </thead>
                <tbody>
                  {systems.isPending ? (
                    <SkeletonRows columns={5 + METRICS.length} />
                  ) : (
                    systems.data.map((s) => (
                      <tr key={s.app} className={trClass}>
                        <th scope="row" className={`${tdClass} font-medium`}>{appLabels[s.app]}</th>
                        <td className={`${tdClass} text-right`}>{s.api.requests.toLocaleString('en-IN')}</td>
                        <td className={`${tdClass} text-right`}>{formatMs(s.api.p95Ms)}</td>
                        <td className={`${tdClass} text-right ${s.api.errors5xx > 0 ? 'text-critical' : ''}`}>{formatPct(s.api.errorRatePct)}</td>
                        <td className={`${tdClass} text-right`}>{s.rum.samples.toLocaleString('en-IN')}</td>
                        {METRICS.map((m) => {
                          const v = s.rum.p75[m]
                          return (
                            <td key={m} className={`${tdClass} text-right ${v === null ? '' : ratingText[rate(m, v)]}`}>
                              {formatMetric(m, v)}
                              {v !== null && <span className="sr-only"> ({ratingLabel[rate(m, v)]})</span>}
                            </td>
                          )
                        })}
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
