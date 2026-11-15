import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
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
              <button type="button" className="text-indigo hover:underline" onClick={() => update({ variantId: undefined })}>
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
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Stock changes</caption>
              <thead className="border-b border-line bg-mist/70 text-xs font-semibold text-ink/70">
                <tr>
                  <th scope="col" className="px-4 py-2">When</th>
                  <th scope="col" className="px-4 py-2">Variant</th>
                  <th scope="col" className="px-4 py-2">Location</th>
                  <th scope="col" className="px-4 py-2">Reason</th>
                  <th scope="col" className="px-4 py-2 text-right">Change</th>
                  <th scope="col" className="px-4 py-2">Reference</th>
                  <th scope="col" className="px-4 py-2">By</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((m) => (
                  <tr key={m.id} className="border-b border-ink/5 last:border-0">
                    <td className="whitespace-nowrap px-4 py-2 text-ink/80">{formatDateTime(m.createdAt)}</td>
                    <td className="px-4 py-2">
                      <button
                        type="button"
                        className="text-left hover:underline"
                        onClick={() => update({ variantId: String(m.variant.id) })}
                      >
                        {variantName(m.variant)}
                      </button>
                      <div className="font-mono text-xs text-ink/60">{m.variant.sku}</div>
                    </td>
                    <td className="px-4 py-2 text-ink/80">{m.location.name}</td>
                    <td className="px-4 py-2">
                      {movementReasonLabels[m.reason]}
                      {m.note && <div className="text-xs text-ink/60">{m.note}</div>}
                    </td>
                    <td className={`px-4 py-2 text-right font-medium tabular-nums ${m.delta < 0 ? 'text-critical' : 'text-ink'}`}>
                      {m.delta > 0 ? `+${m.delta}` : m.delta}
                    </td>
                    <td className="px-4 py-2"><Reference m={m} /></td>
                    <td className="px-4 py-2 text-ink/70">{m.user?.name ?? 'System'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && (
          <Pagination page={page} total={data.total} pageSize={data.pageSize} noun="changes" onPage={(p) => update({ page: String(p) })} />
        )}
      </Card>
    </Page>
  )
}
