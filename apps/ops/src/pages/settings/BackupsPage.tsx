import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Card, ErrorState, LoadingState, Page, ResponsiveTable, StatCard, StatGrid, StatusBadge } from '@boon/ui'
import { errorMessage } from '../../components/shared.tsx'
import { formatDateTime } from '../../lib/format.ts'
import { backupsKey, fetchBackups, formatBytes, runBackupNow, type JobRun } from '../../lib/system.ts'

const runLabel = (r: JobRun) => (r.runKey.startsWith('manual-') ? 'Run now' : 'Nightly')
const statusOf = (r: JobRun) => (r.status === 'OK' ? 'completed' : r.status === 'RUNNING' ? 'processing' : r.status.toLowerCase())

export function BackupsPage() {
  const queryClient = useQueryClient()
  const data = useQuery({
    queryKey: backupsKey,
    queryFn: fetchBackups,
    // Follows a running backup until it finishes.
    refetchInterval: (q) => (q.state.data?.runs.some((r) => r.status === 'RUNNING') ? 10_000 : false),
  })
  const run = useMutation({ mutationFn: runBackupNow, onSuccess: () => queryClient.invalidateQueries({ queryKey: backupsKey }) })

  if (data.isPending) return <Page title="Backups"><LoadingState /></Page>
  if (data.isError) return <Page title="Backups"><ErrorState onRetry={() => data.refetch()} /></Page>
  const { configured, retention, runs } = data.data
  const last = runs[0]
  const lastOk = runs.find((r) => r.status === 'OK')
  const running = runs.some((r) => r.status === 'RUNNING')

  return (
    <Page
      title="Backups"
      subtitle={`Every night at 02:30 IST the database and the uploads (product images and purchase bills) go to Cloudflare R2. Kept: the last ${retention.daily} days plus one a week for ${retention.weekly} weeks before that.`}
      primaryAction={
        <Button variant="primary" onClick={() => run.mutate()} loading={run.isPending} loadingLabel="Starting…" disabled={!configured || running}>
          Run now
        </Button>
      }
    >
      {!configured && (
        <Banner tone="warning" title="Backups are off">
          A developer must fill in Service keys › Cloudflare R2 backups (account ID, access key ID, secret access key and bucket). Nothing runs until all four are set.
        </Banner>
      )}
      {run.isError && <Banner tone="critical">{errorMessage(run.error)}</Banner>}
      {run.isSuccess && <Banner tone="success">Backup started. This page updates when it finishes.</Banner>}
      <StatGrid>
        <StatCard label="Last run" value={last ? formatDateTime(last.startedAt) : 'Never'} />
        <StatCard label="Status" value={last ? <StatusBadge status={statusOf(last)} /> : '—'} />
        <StatCard label="Size" value={formatBytes(lastOk?.sizeBytes ?? null)} hint={lastOk ? `Last good: ${formatDateTime(lastOk.startedAt)}` : undefined} />
        <StatCard label="Runs shown" value={runs.length} />
      </StatGrid>
      <Card title="Recent runs" flush>
        <ResponsiveTable<JobRun>
          label="Recent backups"
          rows={runs}
          rowKey={(r) => r.id}
          empty="No backup has run yet."
          columns={[
            { id: 'at', header: 'Started', cell: (r) => formatDateTime(r.startedAt) },
            { id: 'kind', header: 'Kind', cell: runLabel },
            { id: 'status', header: 'Status', cell: (r) => <StatusBadge status={statusOf(r)} /> },
            { id: 'size', header: 'Size', numeric: true, cell: (r) => formatBytes(r.sizeBytes) },
            { id: 'detail', header: 'Detail', cell: (r) => r.detail ?? '' },
          ]}
          card={{
            primary: (r) => formatDateTime(r.startedAt),
            secondary: (r) => `${runLabel(r)} · ${formatBytes(r.sizeBytes)}${r.detail ? ` · ${r.detail}` : ''}`,
            trailing: (r) => <StatusBadge status={statusOf(r)} />,
          }}
        />
      </Card>
      <Card title="How to restore">
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>In the Cloudflare dashboard open R2, the backup bucket, then the folder backups/&lt;date&gt;/. Download db.sql.gz and uploads.tar.gz.</li>
          <li>Copy them to the server, into /opt/boonbaby. Stop the API first: <code>docker compose -f docker-compose.prod.yml stop api</code>.</li>
          <li>
            Database: recreate it empty, then load the dump:{' '}
            <code>docker compose -f docker-compose.prod.yml exec -T db sh -c 'dropdb -U "$POSTGRES_USER" "$POSTGRES_DB" &amp;&amp; createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'</code>, then{' '}
            <code>gunzip -c db.sql.gz | docker compose -f docker-compose.prod.yml exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'</code>.
          </li>
          <li>
            Uploads: <code>docker run --rm -i -v boonbaby_uploads:/u alpine tar xzf - -C /u &lt; uploads.tar.gz</code>.
          </li>
          <li>Start the API again: <code>docker compose -f docker-compose.prod.yml up -d api</code>, and check the shop, a product image and a purchase bill.</li>
          <li>Dumps hold customer data: delete the downloaded copies when done.</li>
        </ol>
      </Card>
    </Page>
  )
}
