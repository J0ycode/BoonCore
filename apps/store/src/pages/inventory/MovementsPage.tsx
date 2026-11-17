import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { Card, EmptyState, ErrorState, LoadingState, Page, ResponsiveTable } from '@boon/ui'
import { formatDateTime } from '../../lib/format.ts'
import {
  fetchMovements,
  inventoryQueryKey,
  movementReasonLabels,
  type MovementReason,
  type StockMovement,
} from '../../lib/inventory.ts'
import { fieldClass, nextParams, Pagination, useLocations, variantName } from './shared.tsx'

const PAGE_SIZE = 50
const reasons = Object.keys(movementReasonLabels) as MovementReason[]

function Reference({ m }: { m: StockMovement }) {
  if (m.refType === 'transfer' && m.refId) {
    return <Link to={`/transfers/${m.refId}`} className="text-indigo hover:underline">Transfer</Link>
  }
  if (m.refType === 'order' && m.refId) return <span>Order #{m.refId}</span>
  return null
}

function Delta({ delta }: { delta: number }) {
  return <span className={`font-medium tabular-nums ${delta < 0 ? 'text-critical' : 'text-ink'}`}>{delta > 0 ? `+${delta}` : delta}</span>
}

export function MovementsPage() {
  const [params, setParams] = useSearchParams()
  const locations = useLocations()
  const locationId = Number(params.get('locationId')) || undefined
  const variantId = Number(params.get('variantId')) || undefined
  const reasonParam = params.get('reason')
  const reason = reasons.find((r) => r === reasonParam)
  const page = Math.max(1, Number(params.get('page')) || 1)
  const filters = { locationId, variantId, reason, page, pageSize: PAGE_SIZE }
  const movements = useQuery({
    queryKey: [...inventoryQueryKey, 'movements', filters],
    queryFn: () => fetchMovements(filters),
    placeholderData: keepPreviousData,
  })
  const update = (changes: Record<string, string | undefined>) => setParams(nextParams(params, changes))
  const data = movements.data
  const filtered = Boolean(locationId || variantId || reason)

  return (
    <Page title="Stock history" subtitle="Every stock change, newest first." backTo="/" backLabel="Stock">
      <Card flush>
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
          <label className="text-sm">
            <span className="sr-only">Location</span>
            <select className={fieldClass} value={locationId ?? ''} onChange={(e) => update({ locationId: e.target.value || undefined })}>
              <option value="">All locations</option>
              {locations.data?.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="sr-only">Reason</span>
            <select className={fieldClass} value={reason ?? ''} onChange={(e) => update({ reason: e.target.value || undefined })}>
              <option value="">All reasons</option>
              {reasons.map((r) => (
                <option key={r} value={r}>{movementReasonLabels[r]}</option>
              ))}
            </select>
          </label>
          {variantId && data?.items[0] && (
            <p className="flex items-center gap-2 text-sm">
              Variant: <span className="font-medium">{data.items[0].variant.sku}</span>
              <button type="button" className="min-h-11 px-1 text-indigo hover:underline" onClick={() => update({ variantId: undefined })}>
                Show all
              </button>
            </p>
          )}
        </div>
        {movements.isPending ? (
          <LoadingState label="Loading history…" />
        ) : movements.isError ? (
          <ErrorState onRetry={() => movements.refetch()} />
        ) : data && data.items.length === 0 ? (
          <EmptyState heading={filtered ? 'No changes match these filters' : 'No stock changes yet'} />
        ) : (
          <ResponsiveTable
            label="Stock changes"
            rows={data?.items}
            rowKey={(m) => m.id}
            stale={movements.isPlaceholderData}
            columns={[
              { id: 'when', header: 'When', className: 'whitespace-nowrap text-ink/80', cell: (m) => formatDateTime(m.createdAt) },
              {
                id: 'variant',
                header: 'Variant',
                cell: (m) => (
                  <>
                    <button type="button" className="text-left hover:underline" onClick={() => update({ variantId: String(m.variant.id) })}>
                      {variantName(m.variant)}
                    </button>
                    <div className="font-mono text-xs text-ink/60">{m.variant.sku}</div>
                  </>
                ),
              },
              { id: 'location', header: 'Location', className: 'text-ink/80', cell: (m) => m.location.name },
              {
                id: 'reason',
                header: 'Reason',
                cell: (m) => (
                  <>
                    {movementReasonLabels[m.reason]}
                    {m.note && <div className="text-xs text-ink/60">{m.note}</div>}
                  </>
                ),
              },
              { id: 'delta', header: 'Change', numeric: true, cell: (m) => <Delta delta={m.delta} /> },
              { id: 'ref', header: 'Reference', cell: (m) => <Reference m={m} /> },
              { id: 'by', header: 'By', className: 'text-ink/70', cell: (m) => m.user?.name ?? 'System' },
            ]}
            card={{
              primary: (m) => (
                <button type="button" className="text-left hover:underline" onClick={() => update({ variantId: String(m.variant.id) })}>
                  {variantName(m.variant)}
                </button>
              ),
              secondary: (m) => (
                <>
                  {[formatDateTime(m.createdAt), m.location.name, movementReasonLabels[m.reason], m.user?.name ?? 'System'].join(' · ')}
                  {m.note && <span className="block">{m.note}</span>}
                  <span className="block"><Reference m={m} /></span>
                </>
              ),
              trailing: (m) => <Delta delta={m.delta} />,
            }}
          />
        )}
        {data && (
          <Pagination page={page} total={data.total} pageSize={data.pageSize} noun="changes" onPage={(p) => update({ page: String(p) })} />
        )}
      </Card>
    </Page>
  )
}
