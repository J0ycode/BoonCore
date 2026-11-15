import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Card, ErrorState, Field, LoadingState, Page, Select, TableEmptyRow, TableScroll } from '@boon/ui'
import { useDevRequest } from '../api.tsx'
import { devKeys, fetchRum, formatMetric, METRICS, rate, ratingLabel, THRESHOLDS, type Metric } from '../dev.ts'
import { AppPicker, appScope, LineChart, RangePicker, tdClass, theadClass, thClass, trClass, useAppFilter, useRange, VitalCards } from '../shared.tsx'

const ratingText = { good: 'text-success', 'needs-improvement': 'text-warning', poor: 'text-critical' } as const

export function DevPageSpeedPage() {
  const req = useDevRequest()
  const [range, setRange] = useRange()
  const [app, setApp] = useAppFilter()
  const [device, setDevice] = useState('')
  const [metric, setMetric] = useState<Metric>('LCP')
  const rum = useQuery({ queryKey: devKeys.rum(range, app, device), queryFn: () => fetchRum(req, range, app, device) })

  return (
    <Page title="Page speed" subtitle={`Core Web Vitals from real users of ${appScope(app)}, p75 per page type.`}>
      <div className="space-y-6">
        <AppPicker value={app} onChange={setApp} />
        <div className="flex flex-wrap items-end gap-4">
          <RangePicker value={range} onChange={setRange} />
          <Field label="Device">
            <Select value={device} onChange={(e) => setDevice(e.target.value)}>
              <option value="">All devices</option>
              <option value="mobile">Mobile</option>
              <option value="desktop">Desktop</option>
            </Select>
          </Field>
        </div>
        {rum.isPending ? (
          <Card><LoadingState label="Loading page speed…" /></Card>
        ) : rum.isError ? (
          <Card><ErrorState onRetry={() => rum.refetch()} /></Card>
        ) : (
          <>
            <VitalCards vitals={rum.data.metrics} />
            <Card
              title={`${metric} p75 over time`}
              flush
              actions={
                <Field label="Metric">
                  <Select value={metric} onChange={(e) => setMetric(e.target.value as Metric)}>
                    {METRICS.map((m) => <option key={m} value={m}>{m}</option>)}
                  </Select>
                </Field>
              }
            >
              <LineChart
                title={`${THRESHOLDS[metric].label} p75 per ${rum.data.bucket}; dashed line is Google's good threshold`}
                times={rum.data.trend.map((p) => p.t)}
                bucket={rum.data.bucket}
                series={[{ label: `${metric} p75`, color: 'var(--color-indigo)', values: rum.data.trend.map((p) => p.p75[metric]) }]}
                format={(v) => formatMetric(metric, v)}
                threshold={THRESHOLDS[metric].good}
              />
            </Card>
            <Card title="By page" flush>
              <TableScroll label="Web Vitals by page">
                <table className="w-full text-left text-sm">
                  <thead className={theadClass}>
                    <tr>
                      <th scope="col" className={thClass}>Page</th>
                      <th scope="col" className={`${thClass} text-right`}>Samples</th>
                      {METRICS.map((m) => <th key={m} scope="col" className={`${thClass} text-right`}>{m} p75</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {rum.data.routes.length === 0 ? (
                      <TableEmptyRow columns={2 + METRICS.length}>No visitor data in this range yet.</TableEmptyRow>
                    ) : (
                      rum.data.routes.map((r) => (
                        <tr key={r.route} className={trClass}>
                          <th scope="row" className={`${tdClass} font-mono text-xs font-normal`}>{r.route}</th>
                          <td className={`${tdClass} text-right`}>{r.samples}</td>
                          {METRICS.map((m) => {
                            const v = r.p75[m]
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
          </>
        )}
      </div>
    </Page>
  )
}
