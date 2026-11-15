import { useQuery } from '@tanstack/react-query'
import { Card, ErrorState, LoadingState, Page } from '@boon/ui'
import { useDevRequest } from '../api.tsx'
import { BusinessSection } from '../BusinessSection.tsx'
import { devKeys, fetchDevSummary, fetchHealth, formatBytes, formatMs, formatPct, formatUptime } from '../dev.ts'
import { AppPicker, appScope, RangePicker, Stat, useAppFilter, useRange, VitalCards } from '../shared.tsx'

const REFRESH_MS = 30_000

export function DevOverviewPage() {
  const req = useDevRequest()
  const [range, setRange] = useRange()
  const [app, setApp] = useAppFilter()
  const summary = useQuery({ queryKey: devKeys.summary(range, app), queryFn: () => fetchDevSummary(req, range, app), refetchInterval: REFRESH_MS })
  const health = useQuery({ queryKey: devKeys.health, queryFn: () => fetchHealth(req), refetchInterval: REFRESH_MS })

  return (
    <Page title="Developer overview" subtitle="Real-user page speed, API latency, server health and business numbers for every system. Refreshes every 30 seconds.">
      <div className="space-y-6">
        <AppPicker value={app} onChange={setApp} />
        <RangePicker value={range} onChange={setRange} />
        {summary.isPending ? (
          <Card><LoadingState label="Loading performance…" /></Card>
        ) : summary.isError ? (
          <Card><ErrorState onRetry={() => summary.refetch()} /></Card>
        ) : (
          <>
            <section aria-labelledby="vitals-heading" className="space-y-3">
              <h2 id="vitals-heading" className="text-lg font-semibold">Web Vitals ({appScope(app)}, p75)</h2>
              <VitalCards vitals={summary.data.webVitals} />
            </section>
            <section aria-labelledby="api-heading" className="space-y-3">
              <h2 id="api-heading" className="text-lg font-semibold">API ({appScope(app)})</h2>
              <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Stat label="Requests" value={summary.data.api.requests.toLocaleString('en-IN')} />
                <Stat label="p95 latency" value={formatMs(summary.data.api.p95Ms)} tone={(summary.data.api.p95Ms ?? 0) > 1000 ? 'warning' : undefined} />
                <Stat label="Average latency" value={formatMs(summary.data.api.avgMs)} />
                <Stat
                  label="5xx error rate"
                  value={formatPct(summary.data.api.errorRatePct)}
                  tone={(summary.data.api.errorRatePct ?? 0) >= 1 ? 'critical' : undefined}
                />
              </dl>
            </section>
            <section aria-labelledby="biz-heading" className="space-y-3">
              <h2 id="biz-heading" className="text-lg font-semibold">Website checkout</h2>
              <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Stat label="Orders today" value={summary.data.business.ordersToday} />
                <Stat
                  label={`Checkout success (${summary.data.business.checkoutsPaid} of ${summary.data.business.checkoutsCreated})`}
                  value={formatPct(summary.data.business.checkoutSuccessPct)}
                />
                <Stat label="Cashfree failures" value={summary.data.business.cashfreeFailures} tone={summary.data.business.cashfreeFailures > 0 ? 'warning' : undefined} />
                <Stat label="OTPs waiting to send" value={summary.data.business.pendingOtp} tone={summary.data.business.pendingOtp > 0 ? 'warning' : undefined} />
              </dl>
            </section>
          </>
        )}
        <BusinessSection />
        <section aria-labelledby="server-heading" className="space-y-3">
          <h2 id="server-heading" className="text-lg font-semibold">Server and database</h2>
          {health.isPending ? (
            <Card><LoadingState label="Loading server health…" /></Card>
          ) : health.isError ? (
            <Card><ErrorState onRetry={() => health.refetch()} /></Card>
          ) : (
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Uptime" value={formatUptime(health.data.process.uptimeSeconds)} />
              <Stat label="Process memory (RSS)" value={formatBytes(health.data.process.rssBytes)} />
              <Stat
                label="Event-loop delay p99"
                value={`${health.data.process.eventLoopDelayMs.p99} ms`}
                tone={health.data.process.eventLoopDelayMs.p99 > 100 ? 'warning' : undefined}
              />
              <Stat
                label={`Load (1 min, ${health.data.host.cpuCount} CPUs)`}
                value={health.data.host.loadAvg[0].toFixed(2)}
                tone={health.data.host.loadAvg[0] > health.data.host.cpuCount ? 'warning' : undefined}
              />
              <Stat label="Database size" value={formatBytes(health.data.db.sizeBytes)} />
              <Stat label="DB connections" value={`${health.data.db.connections.active} active / ${health.data.db.connections.total}`} />
              <Stat
                label="DB cache hit ratio"
                value={health.data.db.cacheHitRatio === null ? '—' : `${(health.data.db.cacheHitRatio * 100).toFixed(1)}%`}
                tone={health.data.db.cacheHitRatio !== null && health.data.db.cacheHitRatio < 0.95 ? 'warning' : undefined}
              />
              <Stat label="Version" value={<span className="text-base">{health.data.process.version}</span>} />
            </dl>
          )}
        </section>
      </div>
    </Page>
  )
}
