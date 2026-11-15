import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Button, ButtonLink, Card, DeleteButton, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { TransferDeleteDialog, useCanDelete } from '../../components/StoreDeleteDialogs.tsx'
import { formatDateTime } from '../../lib/format.ts'
import { fetchTransfers, inventoryQueryKey, type TransferStatus } from '../../lib/inventory.ts'
import { fieldClass, nextParams, Pagination, TransferStatusBadge } from './shared.tsx'

const PAGE_SIZE = 25
const statuses: { value: TransferStatus; label: string }[] = [
  { value: 'DRAFT', label: 'Draft' },
  { value: 'SENT', label: 'In transit' },
  { value: 'RECEIVED', label: 'Received' },
  { value: 'CANCELLED', label: 'Cancelled' },
]

export function TransfersPage() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const status = statuses.find((s) => s.value === params.get('status'))?.value
  const page = Math.max(1, Number(params.get('page')) || 1)
  const filters = { q: q || undefined, status, page, pageSize: PAGE_SIZE }
  const transfers = useQuery({
    queryKey: [...inventoryQueryKey, 'transfers', filters],
    queryFn: () => fetchTransfers(filters),
    placeholderData: keepPreviousData,
  })
  const update = (changes: Record<string, string | undefined>) => setParams(nextParams(params, changes))
  const onSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    update({ q: String(new FormData(e.currentTarget).get('q') ?? '').trim() || undefined })
  }
  const data = transfers.data
  const filtered = Boolean(q || status)
  const canDelete = useCanDelete()
  const queryClient = useQueryClient()
  const [deleting, setDeleting] = useState<{ id: number; number: string; status: TransferStatus } | null>(null)

  return (
    <Page
      title="Transfers"
      backTo="/"
      backLabel="Stock"
      primaryAction={<ButtonLink to="/transfers/new" variant="primary">Create transfer</ButtonLink>}
    >
      <Card flush>
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
          <form role="search" onSubmit={onSearch} className="flex min-w-64 flex-1 gap-2">
            <label htmlFor="transfer-search" className="sr-only">Search transfers</label>
            <input
              id="transfer-search"
              name="q"
              type="search"
              key={q}
              defaultValue={q}
              placeholder="Transfer number, e.g. TR-000012"
              className={`${fieldClass} flex-1`}
            />
            <Button type="submit">Search</Button>
          </form>
          <label className="text-sm">
            <span className="sr-only">Status</span>
            <select className={fieldClass} value={status ?? ''} onChange={(e) => update({ status: e.target.value || undefined })}>
              <option value="">Any status</option>
              {statuses.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
          </label>
        </div>
        {transfers.isPending ? (
          <LoadingState label="Loading transfers…" />
        ) : transfers.isError ? (
          <ErrorState onRetry={() => transfers.refetch()} />
        ) : data && data.items.length === 0 ? (
          <EmptyState
            heading={filtered ? 'No transfers match these filters' : 'No transfers yet'}
            action={filtered ? undefined : <ButtonLink to="/transfers/new" variant="primary">Create transfer</ButtonLink>}
          >
            {filtered ? 'Try a different search or clear the filters.' : 'Move stock from the warehouse to your shops and the website.'}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Transfers</caption>
              <thead className="border-b border-line bg-mist/70 text-xs font-semibold text-ink/70">
                <tr>
                  <th scope="col" className="px-4 py-2">Transfer</th>
                  <th scope="col" className="px-4 py-2">From</th>
                  <th scope="col" className="px-4 py-2">To</th>
                  <th scope="col" className="px-4 py-2">Status</th>
                  <th scope="col" className="px-4 py-2 text-right">Lines</th>
                  <th scope="col" className="px-4 py-2">Created</th>
                  {canDelete && <th scope="col" className="w-12 px-2 py-2"><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {data?.items.map((t) => (
                  <tr key={t.id} className="border-b border-ink/5 last:border-0 hover:bg-mist/60">
                    <td className="px-4 py-2">
                      <Link to={`/transfers/${t.id}`} className="font-medium text-ink hover:underline">{t.number}</Link>
                    </td>
                    <td className="px-4 py-2 text-ink/80">{t.fromLocation.name}</td>
                    <td className="px-4 py-2 text-ink/80">{t.toLocation.name}</td>
                    <td className="px-4 py-2"><TransferStatusBadge status={t.status} /></td>
                    <td className="px-4 py-2 text-right tabular-nums">{t._count.items}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-ink/70">{formatDateTime(t.createdAt)}</td>
                    {canDelete && (
                      <td className="px-2 py-1 text-right">
                        {/* Sent/received transfers open the dialog too, which explains why they cannot be deleted. */}
                        <DeleteButton name={`transfer ${t.number}`} onClick={() => setDeleting({ id: t.id, number: t.number, status: t.status })} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && (
          <Pagination page={page} total={data.total} pageSize={data.pageSize} noun="transfers" onPage={(p) => update({ page: String(p) })} />
        )}
      </Card>
      <TransferDeleteDialog
        transfer={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={() => void queryClient.invalidateQueries({ queryKey: inventoryQueryKey })}
      />
    </Page>
  )
}
