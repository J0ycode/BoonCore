import { useQuery } from '@tanstack/react-query'
import { Card, ErrorState, LoadingState, Page, ResponsiveTable, StatCard, StatGrid, StatusBadge } from '@boon/ui'
import { formatDateTime } from '../../lib/format.ts'
import { fetchUptime, formatBytes, formatDuration, uptimeKey, type UptimeOverview } from '../../lib/system.ts'

type Incident = UptimeOverview['incidents'][number]
const pct = (value: number | null) => (value === null ? '—' : `${value}%`)
const check = (ok: boolean | null, na = 'Not set up') => (ok === null ? <StatusBadge status="draft" label={na} /> : <StatusBadge status={ok ? 'active' : 'failed'} label={ok ? 'OK' : 'Problem'} />)

export function UptimePage() {
  const data = useQuery({ queryKey: uptimeKey, queryFn: fetchUptime, refetchInterval: 60_000 })
  if (data.isPending) return <Page title="Uptime"><LoadingState /></Page>
  if (data.isError) return <Page title="Uptime"><ErrorState onRetry={() => data.refetch()} /></Page>
  const { current, uptime24h, uptime7d, incidents } = data.data

  return (
    <Page
      title="Uptime"
      subtitle="The server checks the API, the database, free disk space and the last backup every 5 minutes (kept 30 days). Missing checks count as down. A GitHub Actions monitor also checks the site from outside every 10 minutes."
    >
      <StatGrid>
        <StatCard label="Now" value={current ? <StatusBadge status={current.ok ? 'active' : 'failed'} label={current.ok ? 'All good' : 'Problem'} /> : '—'} hint={current ? `Checked ${formatDateTime(current.slot)}` : 'No checks yet'} />
        <StatCard label="Uptime, 24 hours" value={pct(uptime24h)} />
        <StatCard label="Uptime, 7 days" value={pct(uptime7d)} />
        <StatCard label="Free disk" value={formatBytes(current?.diskFreeBytes ?? null)} />
      </StatGrid>
      {current && (
        <Card title="Latest check">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div><dt className="text-muted">API</dt><dd>{check(current.apiOk)}</dd></div>
            <div><dt className="text-muted">Database</dt><dd>{check(current.dbOk)}</dd></div>
            <div><dt className="text-muted">Disk space</dt><dd>{check(current.diskOk)}</dd></div>
            <div>
              <dt className="text-muted">Backup</dt>
              <dd>
                {check(current.backupOk)}
                {current.backupAgeHours !== null && <span className="ml-2 text-muted">{current.backupAgeHours} h old</span>}
              </dd>
            </div>
          </dl>
        </Card>
      )}
      <Card title="Recent incidents" flush>
        <ResponsiveTable<Incident>
          label="Recent incidents"
          rows={incidents}
          rowKey={(i) => `${i.from}-${i.reason}`}
          empty="No incidents in the last 7 days."
          columns={[
            { id: 'from', header: 'From', cell: (i) => formatDateTime(i.from) },
            { id: 'length', header: 'Length', cell: (i) => formatDuration(i.from, i.to) },
            { id: 'reason', header: 'What happened', cell: (i) => i.reason },
          ]}
          card={{ primary: (i) => i.reason, secondary: (i) => `${formatDateTime(i.from)} · ${formatDuration(i.from, i.to)}` }}
        />
      </Card>
    </Page>
  )
}
