import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { Card, EmptyState, ErrorState, LoadingState, Page, Pagination, TableScroll } from '@boon/ui'
import { fetchAudit } from '../../lib/credentials.ts'

const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })

export function AuditLogPage() {
  const [params, setParams] = useSearchParams()
  const page = Math.max(1, Number(params.get('page')) || 1)
  const audit = useQuery({ queryKey: ['ops', 'audit', page], queryFn: () => fetchAudit(page), placeholderData: keepPreviousData })

  return (
    <Page title="Audit log" subtitle="Changes to credentials, staff logins, customer accounts and the vault. Values are never recorded.">
      <Card flush>
        {audit.isPending ? (
          <LoadingState />
        ) : audit.isError ? (
          <ErrorState onRetry={() => audit.refetch()} />
        ) : audit.data.entries.length === 0 ? (
          <EmptyState heading="Nothing recorded yet" />
        ) : (
          <TableScroll label="Audit log">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-ink/60">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">When</th>
                  <th scope="col" className="px-4 py-2 font-medium">Who</th>
                  <th scope="col" className="px-4 py-2 font-medium">Action</th>
                  <th scope="col" className="px-4 py-2 font-medium">Target</th>
                  <th scope="col" className="px-4 py-2 font-medium">Fields</th>
                  <th scope="col" className="px-4 py-2 font-medium">IP</th>
                </tr>
              </thead>
              <tbody>
                {audit.data.entries.map((e) => (
                  <tr key={e.id} className="border-b border-ink/5 last:border-0">
                    <td className="whitespace-nowrap px-4 py-2">{dateTime.format(new Date(e.createdAt))}</td>
                    <td className="px-4 py-2">{e.actor?.name ?? <span className="text-ink/50">Removed user</span>}</td>
                    <td className="px-4 py-2 font-mono text-xs">{e.action}</td>
                    <td className="px-4 py-2">{e.targetType}{e.targetId ? ` #${e.targetId}` : ''}</td>
                    <td className="px-4 py-2">{e.fields.join(', ') || <span className="text-ink/50">None</span>}</td>
                    <td className="px-4 py-2 text-ink/60">{e.ip ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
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
