import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { ButtonLink, Card, DeleteButton, EmptyState, ErrorState, Page, ResponsiveTable, Tabs, Toolbar, useDebounced } from '@boon/ui'
import { TransferDeleteDialog, useCanDelete } from '../../components/StoreDeleteDialogs.tsx'
import { formatDateTime } from '../../lib/format.ts'
import { fetchTransfers, inventoryQueryKey, type TransferStatus } from '../../lib/inventory.ts'
import { ReturnRequests, returnFilters, type ReturnFilter } from './ReturnRequests.tsx'
import { nextParams, Pagination, TransferStatusBadge } from './shared.tsx'

const PAGE_SIZE = 25
const statuses: { value: TransferStatus; label: string }[] = [
  { value: 'DRAFT', label: 'Draft' },
  { value: 'SENT', label: 'In transit' },
  { value: 'RECEIVED', label: 'Received' },
  { value: 'CANCELLED', label: 'Cancelled' },
]
type Tab = 'transfers' | 'returns'

export function TransfersPage() {
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('tab') === 'returns' ? 'returns' : 'transfers'
  const q = params.get('q') ?? ''
  const status = statuses.find((s) => s.value === params.get('status'))?.value
  const page = Math.max(1, Number(params.get('page')) || 1)
  const requested = params.get('requests') ?? ''
  const returnFilter: ReturnFilter = (returnFilters as string[]).includes(requested) ? (requested as ReturnFilter) : 'OPEN'
  const filters = { q: q || undefined, status, page, pageSize: PAGE_SIZE }
  const transfers = useQuery({
    queryKey: [...inventoryQueryKey, 'transfers', filters],
    queryFn: () => fetchTransfers(filters),
    placeholderData: keepPreviousData,
    enabled: tab === 'transfers',
  })
  const update = (changes: Record<string, string | undefined>) => setParams(nextParams(params, changes))
  // The search box writes to the URL once typing pauses, so each keystroke does not hit the API.
  const [draft, setDraft] = useState(q)
  const settled = useDebounced(draft.trim())
  useEffect(() => {
    if (settled !== q) setParams((p) => nextParams(p, { q: settled || undefined }), { replace: true })
  }, [settled, q, setParams])
  const data = transfers.data
  const filtered = Boolean(q || status)
  const canDelete = useCanDelete()
  const queryClient = useQueryClient()
  const [deleting, setDeleting] = useState<{ id: number; number: string; status: TransferStatus } | null>(null)

  return (
    <Page
      title="Transfers"
      subtitle="Move stock between the warehouse, shops and the website"
      primaryAction={<ButtonLink to="/transfers/new" variant="primary" icon="plus">New transfer</ButtonLink>}
      actions={[{ label: 'Ask a shop to send back', icon: 'back', to: '/transfers/return-request' }]}
      tabs={
        <Tabs
          label="Transfers views"
          items={[{ id: 'transfers', label: 'Transfers' }, { id: 'returns', label: 'Return requests' }]}
          value={tab}
          onChange={(id) => setParams(id === 'returns' ? { tab: 'returns' } : {})}
        />
      }
    >
      {tab === 'returns' ? (
        <Card flush>
          <ReturnRequests filter={returnFilter} onFilter={(f) => update({ requests: f === 'OPEN' ? undefined : f })} />
        </Card>
      ) : (
        <Card flush>
          <div className="border-b border-line p-4">
            <Toolbar
              search={draft}
              onSearch={setDraft}
              searchLabel="Search transfers"
              searchPlaceholder="Transfer number, e.g. TR-000012"
              activeFilters={status ? 1 : 0}
              onClearFilters={() => update({ status: undefined })}
              filters={
                <label className="grid gap-1 text-sm sm:flex sm:items-center sm:gap-2">
                  <span className="font-medium sm:sr-only">Status</span>
                  <select className="rounded-lg border px-3 py-1.5" value={status ?? ''} onChange={(e) => update({ status: e.target.value || undefined })}>
                    <option value="">Any status</option>
                    {statuses.map((s) => (
                      <option key={s.value} value={s.value}>{s.label}</option>
                    ))}
                  </select>
                </label>
              }
            />
          </div>
          {transfers.isError && !data ? (
            <ErrorState onRetry={() => transfers.refetch()} />
          ) : data && data.items.length === 0 ? (
            <EmptyState
              heading={filtered ? 'No transfers match these filters' : 'No transfers yet'}
              action={filtered ? undefined : <ButtonLink to="/transfers/new" variant="primary">New transfer</ButtonLink>}
            >
              {filtered ? 'Try a different search or clear the filters.' : 'Move stock from the warehouse to your shops and the website.'}
            </EmptyState>
          ) : (
            <ResponsiveTable
              label="Transfers"
              rows={data?.items}
              rowKey={(t) => t.id}
              loading={transfers.isPending}
              stale={transfers.isPlaceholderData}
              rowHref={(t) => `/transfers/${t.id}`}
              columns={[
                { id: 'number', header: 'Transfer', cell: (t) => t.number },
                { id: 'from', header: 'From', cell: (t) => t.fromLocation.name },
                { id: 'to', header: 'To', cell: (t) => t.toLocation.name },
                { id: 'status', header: 'Status', cell: (t) => <TransferStatusBadge status={t.status} /> },
                { id: 'lines', header: 'Lines', numeric: true, cell: (t) => t._count.items },
                { id: 'created', header: 'Created', cell: (t) => <span className="whitespace-nowrap text-muted">{formatDateTime(t.createdAt)}</span> },
              ]}
              card={{
                primary: (t) => t.number,
                secondary: (t) => `${t.fromLocation.name} → ${t.toLocation.name} · ${formatDateTime(t.createdAt)}`,
                trailing: (t) => (
                  <>
                    <TransferStatusBadge status={t.status} />
                    <span className="text-[13px] text-muted">{t._count.items} lines</span>
                  </>
                ),
              }}
              rowActions={
                canDelete
                  ? (t) => (
                      // Sent/received transfers open the dialog too, which explains why they cannot be deleted.
                      <DeleteButton name={`transfer ${t.number}`} onClick={() => setDeleting({ id: t.id, number: t.number, status: t.status })} />
                    )
                  : undefined
              }
              rowActionsLabel="Delete"
            />
          )}
          {data && (
            <Pagination page={page} total={data.total} pageSize={data.pageSize} noun="transfers" onPage={(p) => update({ page: String(p) })} />
          )}
        </Card>
      )}
      <TransferDeleteDialog
        transfer={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={() => void queryClient.invalidateQueries({ queryKey: inventoryQueryKey })}
      />
    </Page>
  )
}
