import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Banner, Button, ButtonLink, EmptyState, ErrorState, ResponsiveTable, StatusBadge, Tabs, type BadgeTone } from '@boon/ui'
import { formatDateTime } from '../../lib/format.ts'
import { inventoryQueryKey } from '../../lib/inventory.ts'
import { cancelReturnRequest, fetchStockRequests, requestStatusLabel, stockRequestsKey, type RequestStatus, type StockRequest } from '../../lib/stockRequests.ts'
import { errorMessage } from './shared.tsx'

type Filter = 'OPEN' | 'FULFILLED' | 'DECLINED' | 'ALL'
const filters: { id: Filter; label: string }[] = [
  { id: 'OPEN', label: 'Open' },
  { id: 'FULFILLED', label: 'Sent' },
  { id: 'DECLINED', label: 'Declined' },
  { id: 'ALL', label: 'All' },
]
const tones: Record<RequestStatus, BadgeTone> = { OPEN: 'attention', APPROVED: 'info', PARTIAL: 'info', FULFILLED: 'success', DECLINED: 'critical', CANCELLED: 'neutral' }

const pieces = (req: StockRequest) => {
  const asked = req.lines.reduce((s, l) => s + l.qty, 0)
  const sent = req.lines.reduce((s, l) => s + l.sentQty, 0)
  return sent > 0 ? `${sent} of ${asked} pcs` : `${asked} pcs`
}

function CancelButton({ req }: { req: StockRequest }) {
  const queryClient = useQueryClient()
  const cancel = useMutation({
    mutationFn: () => cancelReturnRequest(req.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: stockRequestsKey })
      void queryClient.invalidateQueries({ queryKey: inventoryQueryKey })
    },
  })
  if (req.status !== 'OPEN') return null
  return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" loading={cancel.isPending} onClick={() => cancel.mutate()} aria-label={`Cancel ${req.number}`}>
        Cancel
      </Button>
      {cancel.isError && <Banner>{errorMessage(cancel.error)}</Banner>}
    </div>
  )
}

/** Requests asking a shop to send stock back (or on to another shop), listed under Transfers. */
export function ReturnRequests({ filter, onFilter }: { filter: Filter; onFilter: (f: Filter) => void }) {
  const status = filter === 'ALL' ? undefined : filter
  const returns = useQuery({
    queryKey: [...stockRequestsKey, 'returns', status ?? 'all'],
    queryFn: () => fetchStockRequests({ type: 'RETURN_REQUEST', status }),
  })
  const rows = returns.data?.items
  return (
    <>
      <Tabs label="Request status" items={filters} value={filter} onChange={onFilter} />
      {rows?.length === 0 && filter === 'OPEN' ? (
        <EmptyState heading="No open return requests" action={<ButtonLink to="/transfers/return-request" variant="primary">Ask a shop to send back</ButtonLink>}>
          Ask a shop to send stock back to the warehouse or on to another shop.
        </EmptyState>
      ) : returns.isError && !rows ? (
        <ErrorState onRetry={() => returns.refetch()} />
      ) : (
        <ResponsiveTable
          label="Return requests"
          rows={rows}
          rowKey={(r) => r.id}
          loading={returns.isPending}
          empty="No return requests with this status."
          columns={[
            { id: 'number', header: 'Request', cell: (r) => <span className="font-medium">{r.number}</span> },
            { id: 'route', header: 'From → to', cell: (r) => `${r.fromLocation.name} → ${r.toLocation.name}` },
            { id: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} label={requestStatusLabel[r.status]} tone={tones[r.status]} /> },
            { id: 'qty', header: 'Pieces', numeric: true, cell: pieces },
            {
              id: 'transfers',
              header: 'Transfers',
              cell: (r) =>
                r.transfers.length === 0 ? <span className="text-muted">None yet</span> : r.transfers.map((t) => (
                  <Link key={t.id} to={`/transfers/${t.id}`} className="mr-2 inline-flex min-h-8 items-center text-indigo hover:underline">{t.number}</Link>
                )),
            },
            { id: 'created', header: 'Asked', cell: (r) => <span className="whitespace-nowrap text-muted">{formatDateTime(r.createdAt)}</span> },
          ]}
          card={{
            primary: (r) => `${r.number} · ${r.fromLocation.name} → ${r.toLocation.name}`,
            secondary: (r) => [formatDateTime(r.createdAt), r.decisionNote, ...r.transfers.map((t) => t.number)].filter(Boolean).join(' · '),
            trailing: (r) => (
              <>
                <StatusBadge status={r.status} label={requestStatusLabel[r.status]} tone={tones[r.status]} />
                <span className="text-[13px] text-muted">{pieces(r)}</span>
              </>
            ),
          }}
          rowActions={(r) => <CancelButton req={r} />}
          rowActionsLabel="Cancel"
        />
      )}
    </>
  )
}

export type ReturnFilter = Filter
export const returnFilters = filters.map((f) => f.id)
