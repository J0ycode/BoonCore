import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { Card, EmptyState, Page, Pagination, ResponsiveTable } from '@boon/ui'
import { fetchAudit } from '../../lib/credentials.ts'

const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })

export function AuditLogPage() {
  const [params, setParams] = useSearchParams()
  const page = Math.max(1, Number(params.get('page')) || 1)
  const audit = useQuery({ queryKey: ['ops', 'audit', page], queryFn: () => fetchAudit(page), placeholderData: keepPreviousData })

  return (
    <Page title="Audit log" subtitle="Changes to credentials, staff logins, customer accounts and the vault. Values are never recorded.">
      <Card flush>
        {audit.data?.entries.length === 0 ? (
          <EmptyState heading="Nothing recorded yet" />
        ) : (
          <ResponsiveTable
            label="Audit log"
            rows={audit.data?.entries}
            rowKey={(e) => e.id}
            loading={audit.isPending}
            error={audit.isError}
            onRetry={() => audit.refetch()}
            stale={audit.isPlaceholderData}
            columns={[
              { id: 'when', header: 'When', className: 'whitespace-nowrap', cell: (e) => dateTime.format(new Date(e.createdAt)) },
              { id: 'who', header: 'Who', cell: (e) => e.actor?.name ?? <span className="text-ink/50">Removed user</span> },
              { id: 'action', header: 'Action', cell: (e) => <span className="font-mono text-xs">{e.action}</span> },
              { id: 'target', header: 'Target', cell: (e) => `${e.targetType}${e.targetId ? ` #${e.targetId}` : ''}` },
              { id: 'fields', header: 'Fields', cell: (e) => e.fields.join(', ') || <span className="text-ink/50">None</span> },
              { id: 'ip', header: 'IP', cell: (e) => <span className="text-ink/60">{e.ip ?? ''}</span> },
            ]}
            card={{
              primary: (e) => <span className="font-mono text-xs">{e.action}</span>,
              secondary: (e) =>
                [
                  e.actor?.name ?? 'Removed user',
                  `${e.targetType}${e.targetId ? ` #${e.targetId}` : ''}`,
                  e.fields.length > 0 ? e.fields.join(', ') : null,
                  e.ip,
                ]
                  .filter(Boolean)
                  .join(' · '),
              trailing: (e) => <span className="text-[13px] text-muted">{dateTime.format(new Date(e.createdAt))}</span>,
            }}
          />
        )}
      </Card>
      {audit.data && (
        <Pagination
          page={page}
          pageSize={audit.data.pageSize}
          total={audit.data.total}
          noun="entries"
          onPage={(p) => setParams({ page: String(p) })}
        />
      )}
    </Page>
  )
}
