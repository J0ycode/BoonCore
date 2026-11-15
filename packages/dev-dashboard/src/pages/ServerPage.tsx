import { useQuery } from '@tanstack/react-query'
import { Card, ErrorState, LoadingState, Page, TableEmptyRow, TableScroll } from '@boon/ui'
import { useDevRequest } from '../api.tsx'
import { devKeys, fetchHealth, formatBytes, formatUptime } from '../dev.ts'
import { Stat, tdClass, theadClass, thClass, trClass } from '../shared.tsx'

/** No system switcher here: one API process and one database serve all five systems. */
export function DevServerPage() {
  const req = useDevRequest()
  const health = useQuery({ queryKey: devKeys.health, queryFn: () => fetchHealth(req), refetchInterval: 30_000 })

  if (health.isPending) return <Page title="Server and database"><Card><LoadingState label="Loading server health…" /></Card></Page>
  if (health.isError) return <Page title="Server and database"><Card><ErrorState onRetry={() => health.refetch()} /></Card></Page>
  const { process: proc, host, db } = health.data
  const usedMem = host.totalMemBytes - host.freeMemBytes

  return (
    <Page title="Server and database" subtitle="Live values from the API container that serves every system. Refreshes every 30 seconds.">
      <div className="space-y-6">
        <section aria-labelledby="proc-heading" className="space-y-3">
          <h2 id="proc-heading" className="text-lg font-semibold">API process</h2>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Uptime" value={formatUptime(proc.uptimeSeconds)} />
            <Stat label="Memory (RSS)" value={formatBytes(proc.rssBytes)} />
            <Stat label="Heap used" value={`${formatBytes(proc.heapUsedBytes)} / ${formatBytes(proc.heapTotalBytes)}`} />
            <Stat label="Event-loop delay p50 / p99" value={`${proc.eventLoopDelayMs.p50} / ${proc.eventLoopDelayMs.p99} ms`} />
            <Stat label="Node" value={proc.nodeVersion} />
            <Stat label="Version" value={<span className="text-base">{proc.version}</span>} />
          </dl>
        </section>
        <section aria-labelledby="host-heading" className="space-y-3">
          <h2 id="host-heading" className="text-lg font-semibold">Host</h2>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label={`Load 1 / 5 / 15 min (${host.cpuCount} CPUs)`} value={host.loadAvg.map((l) => l.toFixed(2)).join(' / ')} />
            <Stat label="System memory used" value={`${formatBytes(usedMem)} / ${formatBytes(host.totalMemBytes)}`} />
            <Stat
              label="Upload disk used"
              value={host.disk ? `${formatBytes(host.disk.usedBytes)} / ${formatBytes(host.disk.totalBytes)}` : 'Unavailable'}
              tone={host.disk && host.disk.freeBytes / host.disk.totalBytes < 0.1 ? 'critical' : undefined}
            />
          </dl>
        </section>
        <section aria-labelledby="db-heading" className="space-y-3">
          <h2 id="db-heading" className="text-lg font-semibold">Database</h2>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Size" value={formatBytes(db.sizeBytes)} />
            <Stat label="Connections (active / total)" value={`${db.connections.active} / ${db.connections.total}`} />
            <Stat label="Cache hit ratio" value={db.cacheHitRatio === null ? '—' : `${(db.cacheHitRatio * 100).toFixed(1)}%`} />
            <Stat
              label="Orders / products / customers"
              value={`${db.rowCounts.orders} / ${db.rowCounts.products} / ${db.rowCounts.customers}`}
            />
          </dl>
          <Card title="Largest tables" flush>
            <TableScroll label="Largest tables">
              <table className="w-full text-left text-sm">
                <thead className={theadClass}>
                  <tr>
                    <th scope="col" className={thClass}>Table</th>
                    <th scope="col" className={`${thClass} text-right`}>Size</th>
                    <th scope="col" className={`${thClass} text-right`}>Rows (estimate)</th>
                  </tr>
                </thead>
                <tbody>
                  {db.tables.map((t) => (
                    <tr key={t.name} className={trClass}>
                      <th scope="row" className={`${tdClass} font-mono text-xs font-normal`}>{t.name}</th>
                      <td className={`${tdClass} text-right`}>{formatBytes(t.bytes)}</td>
                      <td className={`${tdClass} text-right`}>{t.rows.toLocaleString('en-IN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          </Card>
          <Card title="Slowest queries (mean time)" flush>
            {db.slowQueries === null ? (
              <p className="px-4 py-6 text-sm text-ink/60">The pg_stat_statements extension is not installed, so query timings are not available.</p>
            ) : (
              <TableScroll label="Slowest queries">
                <table className="w-full text-left text-sm">
                  <thead className={theadClass}>
                    <tr>
                      <th scope="col" className={thClass}>Query</th>
                      <th scope="col" className={`${thClass} text-right`}>Calls</th>
                      <th scope="col" className={`${thClass} text-right`}>Mean</th>
                      <th scope="col" className={`${thClass} text-right`}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {db.slowQueries.length === 0 ? (
                      <TableEmptyRow columns={4}>No queries recorded yet.</TableEmptyRow>
                    ) : (
                      db.slowQueries.map((q) => (
                        <tr key={q.query} className={trClass}>
                          <td className={`${tdClass} font-mono text-xs break-all`}>{q.query}</td>
                          <td className={`${tdClass} text-right`}>{q.calls.toLocaleString('en-IN')}</td>
                          <td className={`${tdClass} text-right`}>{q.meanMs.toFixed(1)} ms</td>
                          <td className={`${tdClass} text-right`}>{(q.totalMs / 1000).toFixed(1)} s</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </TableScroll>
            )}
          </Card>
        </section>
      </div>
    </Page>
  )
}
