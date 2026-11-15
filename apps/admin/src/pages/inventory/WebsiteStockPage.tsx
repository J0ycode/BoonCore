import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Banner, Button, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { adjustStock, fetchLevels, inventoryQueryKey, type InventoryLevel, type LocationRef, type VariantRef } from '../../lib/inventory.ts'
import { LevelsTable } from './LevelsTable.tsx'
import { Dialog, errorMessage, fieldClass, nextParams, Pagination, useLocations, VariantPicker, variantName } from './shared.tsx'

const PAGE_SIZE = 25
const WEBSITE_CODE = 'WEB'

/** The website sells only the stock at the WEB location. Staff set that quantity here; the store system handles the rest. */
export function WebsiteStockPage() {
  const [params, setParams] = useSearchParams()
  const locations = useLocations()
  const q = params.get('q') ?? ''
  const lowStock = params.get('lowStock') === 'true' || undefined
  const page = Math.max(1, Number(params.get('page')) || 1)
  const website = locations.data?.find((l) => l.code === WEBSITE_CODE)

  const filters = { locationId: website?.id, q: q || undefined, lowStock, page, pageSize: PAGE_SIZE }
  const levels = useQuery({
    queryKey: [...inventoryQueryKey, 'levels', filters],
    queryFn: () => fetchLevels(filters),
    enabled: website !== undefined,
    placeholderData: keepPreviousData,
  })
  const [editing, setEditing] = useState<{ level: InventoryLevel | null } | null>(null)

  const update = (changes: Record<string, string | undefined>) => setParams(nextParams(params, changes))
  const onSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    update({ q: String(new FormData(e.currentTarget).get('q') ?? '').trim() || undefined })
  }
  const data = levels.data
  const filtered = Boolean(q || lowStock)

  return (
    <Page
      title="Website stock"
      subtitle="The website sells only this stock. The warehouse transfers stock here from the store system."
      primaryAction={website && <Button variant="primary" onClick={() => setEditing({ level: null })}>Set stock</Button>}
    >
      {locations.isPending ? (
        <LoadingState label="Loading website stock…" />
      ) : locations.isError ? (
        <ErrorState onRetry={() => locations.refetch()} />
      ) : !website ? (
        <EmptyState heading="Website stock location is missing">Run the database migrations to create it.</EmptyState>
      ) : (
        <Card flush>
          <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
            <form role="search" onSubmit={onSearch} className="flex min-w-64 flex-1 gap-2">
              <label htmlFor="website-stock-search" className="sr-only">Search website stock</label>
              <input
                id="website-stock-search"
                name="q"
                type="search"
                key={q}
                defaultValue={q}
                placeholder="Search by product, variant or SKU"
                className={`${fieldClass} flex-1`}
              />
              <Button type="submit">Search</Button>
            </form>
            <label className="flex items-center gap-2 text-sm">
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
            <EmptyState heading={filtered ? 'Nothing matches these filters' : 'No website stock yet'}>
              {filtered ? 'Try a different search or clear the filters.' : 'Use Set stock or transfer stock to the website from the store system.'}
            </EmptyState>
          ) : (
            data && <LevelsTable items={data.items} onAdjust={(level) => setEditing({ level })} />
          )}
          {data && (
            <Pagination page={page} total={data.total} pageSize={data.pageSize} noun="variants" onPage={(p) => update({ page: String(p) })} />
          )}
        </Card>
      )}

      {website && (
        <Dialog open={editing !== null} title="Set website stock" onClose={() => setEditing(null)}>
          <SetStockForm
            key={editing?.level?.id ?? 'pick'}
            location={website}
            given={editing?.level?.variant ?? null}
            quantity={editing?.level?.quantity ?? 0}
            onClose={() => setEditing(null)}
          />
        </Dialog>
      )}
    </Page>
  )
}

function SetStockForm({ location, given, quantity, onClose }: {
  location: LocationRef
  given: VariantRef | null
  quantity: number
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const ids = { amount: useId(), note: useId() }
  const [picked, setPicked] = useState<VariantRef | null>(null)
  const variant = given ?? picked
  const [amount, setAmount] = useState(given ? String(quantity) : '')
  const [note, setNote] = useState('')

  const save = useMutation({
    mutationFn: adjustStock,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: inventoryQueryKey })
      onClose()
    },
  })

  const n = Number(amount)
  const valid = amount.trim() !== '' && Number.isInteger(n) && n >= 0 && note.trim() !== ''

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!variant || !valid) return
    save.mutate({ locationId: location.id, variantId: variant.id, setTo: n, reason: 'ADJUST', note: note.trim() })
  }

  if (!variant) {
    return (
      <div className="space-y-4">
        <VariantPicker label="Find a variant" onPick={setPicked} />
        <div className="flex justify-end">
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 text-sm">
      <p>
        <span className="font-medium">{variantName(variant)}</span>
        <span className="ml-2 font-mono text-xs text-ink/60">{variant.sku}</span>
        {given && <span className="block text-ink/60">Website stock now: {quantity}</span>}
      </p>
      <div>
        <label htmlFor={ids.amount} className="mb-1 block font-medium">New quantity</label>
        <input
          id={ids.amount}
          type="number"
          inputMode="numeric"
          step={1}
          min={0}
          required
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className={`${fieldClass} w-full tabular-nums`}
        />
      </div>
      <div>
        <label htmlFor={ids.note} className="mb-1 block font-medium">Reason for the change</label>
        <input
          id={ids.note}
          required
          maxLength={300}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className={`${fieldClass} w-full`}
        />
      </div>
      {save.isError && <Banner title="Stock not changed">{errorMessage(save.error)}</Banner>}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!valid} loading={save.isPending} loadingLabel="Saving…">
          Save
        </Button>
      </div>
    </form>
  )
}
