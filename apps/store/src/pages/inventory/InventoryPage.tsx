import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Button, ButtonLink, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { useCanManageStock } from '../../lib/access.ts'
import { fetchLevels, inventoryQueryKey, type InventoryLevel } from '../../lib/inventory.ts'
import { AdjustDialog } from './AdjustDialog.tsx'
import { LevelsTable } from './LevelsTable.tsx'
import { fieldClass, nextParams, Pagination, useLocations } from './shared.tsx'

const PAGE_SIZE = 25

export function InventoryPage() {
  const [params, setParams] = useSearchParams()
  const locations = useLocations()
  const canManage = useCanManageStock()
  const q = params.get('q') ?? ''
  const lowStock = params.get('lowStock') === 'true' || undefined
  const page = Math.max(1, Number(params.get('page')) || 1)
  const locationId =
    Number(params.get('locationId')) || locations.data?.find((l) => l.code === 'MAIN')?.id || locations.data?.[0]?.id
  const location = locations.data?.find((l) => l.id === locationId)

  const filters = { locationId, q: q || undefined, lowStock, page, pageSize: PAGE_SIZE }
  const levels = useQuery({
    queryKey: [...inventoryQueryKey, 'levels', filters],
    queryFn: () => fetchLevels(filters),
    enabled: locationId !== undefined,
    placeholderData: keepPreviousData,
  })
  const [adjusting, setAdjusting] = useState<{ level: InventoryLevel | null } | null>(null)

  const update = (changes: Record<string, string | undefined>) => setParams(nextParams(params, changes))
  const onSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    update({ q: String(new FormData(e.currentTarget).get('q') ?? '').trim() || undefined })
  }
  const data = levels.data
  const filtered = Boolean(q || lowStock)

  return (
    <Page
      title="Stock"
      subtitle="All stock is received at the main warehouse and transferred from there to the shops and the website."
      primaryAction={canManage && location && <Button variant="primary" onClick={() => setAdjusting({ level: null })}>Add stock</Button>}
      actions={
        canManage
          ? [
              { label: 'Transfers', icon: 'transfer', to: '/transfers' },
              { label: 'History', icon: 'history', to: '/movements' },
            ]
          : []
      }
    >
      {locations.isPending ? (
        <LoadingState label="Loading locations…" />
      ) : locations.isError ? (
        <ErrorState onRetry={() => locations.refetch()} />
      ) : !location ? (
        canManage ? (
          <EmptyState heading="No locations yet" action={<ButtonLink to="/locations" variant="primary">Add location</ButtonLink>}>
            Add a warehouse or store to start tracking stock.
          </EmptyState>
        ) : (
          <EmptyState heading="No shops available">You are not assigned to an active shop. Ask the owner to assign one.</EmptyState>
        )
      ) : (
        <Card flush>
          <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
            <label className="text-sm">
              <span className="sr-only">Location</span>
              <select className={fieldClass} value={location.id} onChange={(e) => update({ locationId: e.target.value })}>
                {locations.data.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}{l.active ? '' : ' (inactive)'}</option>
                ))}
              </select>
            </label>
            <form role="search" onSubmit={onSearch} className="flex w-full min-w-0 flex-1 gap-2 sm:w-auto sm:min-w-64">
              <label htmlFor="inventory-search" className="sr-only">Search stock</label>
              <input
                id="inventory-search"
                name="q"
                type="search"
                key={q}
                defaultValue={q}
                placeholder="Search by product, variant or SKU"
                className={`${fieldClass} flex-1`}
              />
              <Button type="submit">Search</Button>
            </form>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={Boolean(lowStock)}
                onChange={(e) => update({ lowStock: e.target.checked ? 'true' : undefined })}
              />
              Low stock only
            </label>
          </div>

          {levels.isPending ? (
            <LoadingState label="Loading stock…" />
          ) : levels.isError ? (
            <ErrorState onRetry={() => levels.refetch()} />
          ) : data && data.items.length === 0 ? (
            <EmptyState heading={filtered ? 'Nothing matches these filters' : `No stock at ${location.name} yet`}>
              {filtered ? 'Try a different search or clear the filters.' : canManage ? 'Use Add stock to receive goods here.' : 'Nothing has been received here yet.'}
            </EmptyState>
          ) : (
            data && <LevelsTable items={data.items} onAdjust={canManage ? (level) => setAdjusting({ level }) : undefined} />
          )}
          {data && (
            <Pagination page={page} total={data.total} pageSize={data.pageSize} noun="variants" onPage={(p) => update({ page: String(p) })} />
          )}
        </Card>
      )}

      {canManage && location && (
        <AdjustDialog
          open={adjusting !== null}
          location={location}
          variant={adjusting?.level?.variant ?? null}
          quantity={adjusting?.level?.quantity ?? 0}
          onClose={() => setAdjusting(null)}
        />
      )}
    </Page>
  )
}
