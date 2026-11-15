import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { useCanManageStock } from '../../lib/access.ts'
import { fetchLowStock, inventoryQueryKey, type InventoryLevel } from '../../lib/inventory.ts'
import { AdjustDialog } from './AdjustDialog.tsx'
import { LevelsTable } from './LevelsTable.tsx'
import { fieldClass, nextParams, Pagination, useLocations } from './shared.tsx'

const PAGE_SIZE = 50

export function LowStockPage() {
  const [params, setParams] = useSearchParams()
  const locations = useLocations()
  const canManage = useCanManageStock()
  const locationId = Number(params.get('locationId')) || undefined
  const page = Math.max(1, Number(params.get('page')) || 1)
  const filters = { locationId, page, pageSize: PAGE_SIZE }
  const rows = useQuery({
    queryKey: [...inventoryQueryKey, 'low-stock', filters],
    queryFn: () => fetchLowStock(filters),
    placeholderData: keepPreviousData,
  })
  const [adjusting, setAdjusting] = useState<InventoryLevel | null>(null)
  const update = (changes: Record<string, string | undefined>) => setParams(nextParams(params, changes))
  const data = rows.data

  return (
    <Page title="Low stock" subtitle="Active variants at or below their low-stock alert." backTo="/" backLabel="Stock">
      <Card flush>
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
          <label className="text-sm">
            <span className="sr-only">Location</span>
            <select className={fieldClass} value={locationId ?? ''} onChange={(e) => update({ locationId: e.target.value || undefined })}>
              <option value="">{canManage ? 'All locations' : 'All my shops'}</option>
              {locations.data?.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </label>
        </div>
        {rows.isPending ? (
          <LoadingState label="Loading low stock…" />
        ) : rows.isError ? (
          <ErrorState onRetry={() => rows.refetch()} />
        ) : data && data.items.length === 0 ? (
          <EmptyState heading="Nothing is running low">Every active variant is above its low-stock alert.</EmptyState>
        ) : (
          data && <LevelsTable items={data.items} showLocation onAdjust={canManage ? setAdjusting : undefined} />
        )}
        {data && (
          <Pagination page={page} total={data.total} pageSize={data.pageSize} noun="rows" onPage={(p) => update({ page: String(p) })} />
        )}
      </Card>
      {adjusting && (
        <AdjustDialog
          open
          location={adjusting.location}
          variant={adjusting.variant}
          quantity={adjusting.quantity}
          onClose={() => setAdjusting(null)}
        />
      )}
    </Page>
  )
}
