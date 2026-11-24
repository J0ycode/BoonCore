import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Banner, Button, CameraScanButton, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { LabelSheet } from '../../components/LabelSheet.tsx'
import { fetchMe, meQueryKey, type StaffUser } from '../../lib/api.ts'
import { formatPaise } from '../../lib/format.ts'
import { fetchLocations, locationsQueryKey, type Location } from '../../lib/inventory.ts'
import {
  expandQuantities,
  fetchBillLabelLines,
  fetchImportLabelLines,
  fetchLabelItems,
  fetchLabelLayout,
  labelLayoutQueryKey,
  labelsPerSheet,
  labelTitle,
  layoutProblem,
  MAX_RECENT_PRODUCTS,
  paginate,
  PRINT_JOB_KEY,
  recentLabelItems,
  resetLabelLayout,
  saveLabelLayout,
  searchLabelItems,
  type LabelItem,
  type LabelLayout,
  type PrintJob,
} from '../../lib/labels.ts'
import { LabelSetupPanel } from './LabelSetupPanel.tsx'
import { SavedLabelsCard } from './SavedLabelsCard.tsx'

type Line = { item: LabelItem; quantity: number }

const canEditLayout = (user: StaffUser) => user.role === 'OWNER' || user.role === 'DEVELOPER'
const PREVIEW_SHEETS = 3
const cellInput = 'w-20 rounded-md border border-line-strong bg-surface px-2 py-1 text-sm tabular-nums'
const RECENT_CHOICES = [10, 20, 50, 100] as const
const clampRecent = (n: number) => Math.min(MAX_RECENT_PRODUCTS, Math.max(1, Math.floor(n) || 1))

/**
 * ?variants=1,2 (from a product; &qty=4,2 sets each count, else its stock), ?bill=7 (a purchase bill: what is in stock
 * from it) or ?import=3 (from a stock import) prefill the sizes to print.
 */
function usePrefill(locationId: number | undefined) {
  const [params] = useSearchParams()
  const variantIds = (params.get('variants') ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0)
  const counts = (params.get('qty') ?? '').split(',').map(Number)
  const countOf = new Map(variantIds.map((id, i) => [id, Number.isInteger(counts[i]) && counts[i] > 0 ? counts[i] : null]))
  const billId = Number(params.get('bill')) || 0
  const importId = Number(params.get('import')) || 0
  return useQuery({
    queryKey: ['admin', 'labels', 'prefill', variantIds.join(','), params.get('qty'), billId, importId, locationId],
    enabled: locationId !== undefined,
    queryFn: async (): Promise<Line[]> => {
      if (billId) return (await fetchBillLabelLines(billId)).items.map(({ quantity, ...item }) => ({ item, quantity }))
      if (importId) return (await fetchImportLabelLines(importId)).items.map(({ quantity, ...item }) => ({ item, quantity }))
      if (!variantIds.length) return []
      return (await fetchLabelItems(variantIds, locationId)).items.map((item) => ({ item, quantity: countOf.get(item.variantId) ?? Math.max(1, item.stock) }))
    },
    staleTime: Infinity,
  })
}

export function LabelsPage() {
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const layout = useQuery({ queryKey: labelLayoutQueryKey, queryFn: fetchLabelLayout })
  const locations = useQuery({ queryKey: locationsQueryKey, queryFn: fetchLocations })
  const physical = (locations.data ?? []).filter((l) => l.active && l.type !== 'ONLINE')
  const defaultLocation = physical.find((l) => l.code === 'MAIN') ?? physical[0]
  const prefill = usePrefill(locations.data ? (defaultLocation?.id ?? 0) : undefined)

  if (layout.isPending || locations.isPending || me.isPending || prefill.isPending) return <LoadingState label="Loading labels…" />
  if (layout.isError || locations.isError || me.isError || prefill.isError) {
    return (
      <Page title="Print labels">
        <ErrorState
          message={prefill.error?.message}
          onRetry={() => {
            void layout.refetch()
            void locations.refetch()
            void prefill.refetch()
          }}
        />
      </Page>
    )
  }
  return (
    <LabelsWorkspace
      key={`${layout.dataUpdatedAt}`}
      saved={layout.data}
      canEdit={me.data ? canEditLayout(me.data) : false}
      userId={Number(me.data?.id)}
      locations={physical}
      defaultLocationId={defaultLocation?.id ?? 0}
      initialLines={prefill.data}
    />
  )
}

function LabelsWorkspace({
  saved,
  canEdit,
  userId,
  locations,
  defaultLocationId,
  initialLines,
}: {
  saved: { layout: LabelLayout; isDefault: boolean }
  canEdit: boolean
  userId: number
  locations: Location[]
  defaultLocationId: number
  initialLines: Line[]
}) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState(saved.layout)
  const [lines, setLines] = useState<Line[]>(initialLines)
  const [locationId, setLocationId] = useState(defaultLocationId)
  const [skip, setSkip] = useState(0)
  const [query, setQuery] = useState('')
  const [submitted, setSubmitted] = useState('')
  /** How many of the most recently added products are listed (null: the list shows the text search instead). */
  const [recent, setRecent] = useState<number | null>(null)
  const [recentChoice, setRecentChoice] = useState('10')
  const [recentCustom, setRecentCustom] = useState('25')
  const [notice, setNotice] = useState<string | null>(null)

  const layoutDirty = JSON.stringify(draft) !== JSON.stringify(saved.layout)
  const save = useMutation({
    mutationFn: () => saveLabelLayout(draft),
    onSuccess: (result) => queryClient.setQueryData(labelLayoutQueryKey, result),
  })
  const resetDefault = useMutation({
    mutationFn: resetLabelLayout,
    onSuccess: (result) => {
      queryClient.setQueryData(labelLayoutQueryKey, result)
      setDraft(result.layout)
    },
  })

  const results = useQuery({
    queryKey: recent ? ['admin', 'labels', 'recent', recent, locationId] : ['admin', 'labels', 'search', submitted, locationId],
    queryFn: () => (recent ? recentLabelItems(recent, locationId || undefined) : searchLabelItems(submitted, locationId || undefined)),
    enabled: recent !== null || submitted.length > 0,
  })

  // Stock of the chosen sizes at the "Stock at" location, kept current when that location changes.
  const lineIds = lines.map((l) => l.item.variantId)
  const lineStock = useQuery({
    queryKey: ['admin', 'labels', 'items', lineIds.join(','), locationId],
    queryFn: () => fetchLabelItems(lineIds, locationId || undefined),
    enabled: lineIds.length > 0,
    placeholderData: (previous) => previous,
  })
  const stockOf = new Map((lineStock.data?.items ?? []).map((i) => [i.variantId, i.stock]))
  const locationName = locations.find((l) => l.id === locationId)?.name

  const add = (item: LabelItem) => {
    setNotice(null)
    setLines((current) =>
      current.some((l) => l.item.variantId === item.variantId)
        ? current.map((l) => (l.item.variantId === item.variantId ? { ...l, quantity: l.quantity + 1 } : l))
        : [...current, { item, quantity: Math.max(1, item.stock) }],
    )
  }

  /** Adds every listed size not already chosen, at its stock count. */
  const addAll = (items: LabelItem[]) => {
    setNotice(null)
    setLines((current) => {
      const have = new Set(current.map((l) => l.item.variantId))
      return [...current, ...items.filter((i) => !have.has(i.variantId)).map((item) => ({ item, quantity: Math.max(1, item.stock) }))]
    })
  }

  const onShowRecent = (e: FormEvent) => {
    e.preventDefault()
    setNotice(null)
    setSubmitted('')
    setRecent(recentChoice === 'custom' ? clampRecent(Number(recentCustom)) : Number(recentChoice))
  }

  /** A scan (USB or camera) adds the exact match straight away; a typed search lists the matches. */
  const runSearch = async (text: string) => {
    const q = text.trim()
    if (!q) return
    const found = await queryClient.fetchQuery({ queryKey: ['admin', 'labels', 'search', q, locationId], queryFn: () => searchLabelItems(q, locationId || undefined) })
    const exact = found.items.find((i) => i.variantId === found.exactVariantId)
    if (exact) {
      add(exact)
      setQuery('')
      setSubmitted('')
      return
    }
    setRecent(null)
    setSubmitted(q)
    if (!found.items.length) setNotice(`Nothing matches "${q}".`)
  }

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    void runSearch(query).catch((err: Error) => setNotice(err.message))
  }

  const stockAt = useMutation({
    mutationFn: () => fetchLabelItems(lines.map((l) => l.item.variantId), locationId || undefined),
    onSuccess: ({ items }) => {
      const byId = new Map(items.map((i) => [i.variantId, i]))
      setLines((current) => current.map((l) => {
        const fresh = byId.get(l.item.variantId)
        return fresh ? { item: fresh, quantity: fresh.stock } : l
      }))
    },
  })

  const problem = layoutProblem(draft)
  const labels = expandQuantities(lines).map((l) => l.item)
  const perSheet = labelsPerSheet(draft)
  const safeSkip = Math.min(Math.max(0, skip), perSheet - 1)
  const pages = problem ? [] : paginate(draft, labels, safeSkip)
  const missingBarcode = lines.filter((l) => !l.item.barcode).length

  const openPrint = (mode: PrintJob['mode']) => {
    const job: PrintJob = { layout: draft, skip: safeSkip, mode, items: mode === 'labels' ? labels : [] }
    localStorage.setItem(PRINT_JOB_KEY, JSON.stringify(job))
    window.open('/labels/print', '_blank')
  }

  return (
    <Page
      title="Print labels"
      subtitle="Barcode labels on A4 label sheets"
      primaryAction={
        <Button variant="primary" disabled={!labels.length || Boolean(problem)} onClick={() => openPrint('labels')}>
          Print {labels.length ? `${labels.length} label${labels.length === 1 ? '' : 's'}` : 'labels'}
        </Button>
      }
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-4">
          <Card title="Sizes to print">
            <form onSubmit={onSearch} className="flex flex-wrap items-end gap-2" role="search">
              <label className="min-w-48 flex-1 text-sm font-medium">
                Scan or search
                <input
                  className="mt-1 w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Barcode, SKU or product name"
                  autoComplete="off"
                  autoFocus
                />
              </label>
              <Button type="submit">Search</Button>
              <CameraScanButton onScan={(code) => void runSearch(code).catch((err: Error) => setNotice(err.message))} />
            </form>
            <form onSubmit={onShowRecent} className="mt-3 flex flex-wrap items-end gap-2" aria-label="Last added products">
              <label className="text-sm font-medium">
                Last added products
                <select className="mt-1 block rounded-md border border-line-strong bg-surface px-2 py-2 text-sm" value={recentChoice} onChange={(e) => setRecentChoice(e.target.value)}>
                  {RECENT_CHOICES.map((n) => (
                    <option key={n} value={n}>Last {n}</option>
                  ))}
                  <option value="custom">Custom number</option>
                </select>
              </label>
              {recentChoice === 'custom' && (
                <label className="text-sm font-medium">
                  How many (1-{MAX_RECENT_PRODUCTS})
                  <input
                    type="number"
                    min={1}
                    max={MAX_RECENT_PRODUCTS}
                    className={`${cellInput} mt-1 block py-2`}
                    value={recentCustom}
                    onChange={(e) => setRecentCustom(e.target.value)}
                  />
                </label>
              )}
              <Button type="submit">Show</Button>
            </form>
            {notice && <p role="status" className="mt-2 text-sm text-ink/70">{notice}</p>}
            {(submitted || recent) && (
              <div className="mt-3">
                {results.isPending ? (
                  <p className="text-sm text-ink/60">{recent ? 'Loading products…' : 'Searching…'}</p>
                ) : results.isError ? (
                  <ErrorState message={results.error.message} onRetry={() => void results.refetch()} />
                ) : results.data.items.length === 0 ? (
                  recent ? <p role="status" className="text-sm text-ink/70">No products have been added yet.</p> : null
                ) : (
                  <>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-ink/70">
                      {recent ? `Sizes of the last ${recent} product${recent === 1 ? '' : 's'} added, newest first` : `Matches for "${submitted}"`}
                      {locationName ? ` · stock at ${locationName}` : ' · stock across all locations'}
                    </p>
                    <Button size="sm" onClick={() => addAll(results.data.items)}>Add all {results.data.items.length}</Button>
                  </div>
                  <ul className="divide-y divide-line rounded-md border border-line">
                    {results.data.items.map((item) => (
                      <li key={item.variantId} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{labelTitle(item)}</span>
                          <span className="text-xs text-ink/60">{item.barcode ?? 'No barcode'} · MRP {formatPaise(item.mrp)} · {item.stock} in stock</span>
                        </span>
                        <Button size="sm" onClick={() => add(item)}>Add</Button>
                      </li>
                    ))}
                  </ul>
                  </>
                )}
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-end gap-3">
              <label className="text-sm font-medium">
                Stock at
                <select className="mt-1 block rounded-md border border-line-strong bg-surface px-2 py-2 text-sm" value={locationId} onChange={(e) => setLocationId(Number(e.target.value))}>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </label>
              <Button disabled={!lines.length} loading={stockAt.isPending} loadingLabel="Loading stock…" onClick={() => stockAt.mutate()}>
                Set quantities to this stock
              </Button>
              <label className="text-sm font-medium">
                Skip first labels
                <input type="number" min={0} max={perSheet - 1} className={`${cellInput} mt-1 block`} value={skip} onChange={(e) => setSkip(Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
              </label>
            </div>
            <p className="mt-1 text-xs text-ink/60">Skip labels already used on a partly used first sheet (counted left to right, top row first).</p>
            {stockAt.isError && <div className="mt-2"><Banner>{stockAt.error.message}</Banner></div>}

            {lines.length === 0 ? (
              <div className="mt-4"><EmptyState heading="No sizes yet">Scan a barcode or search for a product to add its sizes.</EmptyState></div>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Sizes to print</caption>
                  <thead className="border-b border-line text-xs font-semibold text-ink/70">
                    <tr>
                      <th scope="col" className="py-2 pr-3">Size</th>
                      <th scope="col" className="py-2 pr-3 max-sm:hidden">Barcode</th>
                      <th scope="col" className="py-2 pr-3 text-right max-sm:hidden">MRP</th>
                      <th scope="col" className="py-2 pr-3 text-right max-sm:hidden">In stock</th>
                      <th scope="col" className="py-2 pr-3">Labels</th>
                      <th scope="col" className="py-2"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.item.variantId} className="border-b border-ink/5 last:border-0">
                        <td className="py-2 pr-3">
                          {labelTitle(l.item)}
                          {/* Phones: barcode and MRP fold under the size so the row fits at 360px. */}
                          <span className="block font-mono text-xs text-ink/60 [overflow-wrap:anywhere] sm:hidden">
                            {l.item.barcode ?? <span className="text-critical">No barcode</span>} · {formatPaise(l.item.mrp)} · {stockOf.get(l.item.variantId) ?? l.item.stock} in stock
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-mono text-xs max-sm:hidden">{l.item.barcode ?? <span className="text-critical">No barcode</span>}</td>
                        <td className="py-2 pr-3 text-right tabular-nums max-sm:hidden">{formatPaise(l.item.mrp)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums max-sm:hidden">{stockOf.get(l.item.variantId) ?? l.item.stock}</td>
                        <td className="py-2 pr-3">
                          <input
                            type="number"
                            min={0}
                            max={999}
                            aria-label={`Labels for ${labelTitle(l.item)}`}
                            className={cellInput}
                            value={l.quantity}
                            onChange={(e) => {
                              const quantity = Math.min(999, Math.max(0, Math.floor(Number(e.target.value) || 0)))
                              setLines((current) => current.map((x) => (x.item.variantId === l.item.variantId ? { ...x, quantity } : x)))
                            }}
                          />
                        </td>
                        <td className="py-2 text-right">
                          <Button variant="plain" size="sm" onClick={() => setLines((current) => current.filter((x) => x.item.variantId !== l.item.variantId))}>
                            Remove
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {missingBarcode > 0 && <div className="mt-3"><Banner tone="warning">{missingBarcode} size{missingBarcode === 1 ? ' has' : 's have'} no barcode; their labels print without bars.</Banner></div>}
          </Card>

          <SavedLabelsCard
            items={lines.map((l) => ({ variantId: l.item.variantId, quantity: l.quantity }))}
            settings={{ skip: safeSkip, locationId: locationId || null, layout: layoutDirty ? draft : null }}
            userId={userId}
            canDeleteAny={canEdit}
            onLoad={({ batch, items, skipped }) => {
              setLines(items.map(({ quantity, ...item }) => ({ item, quantity })))
              setSkip(batch.settings.skip)
              if (batch.settings.locationId && locations.some((l) => l.id === batch.settings.locationId)) setLocationId(batch.settings.locationId)
              setDraft(batch.settings.layout ?? saved.layout)
              setNotice(
                `Opened "${batch.name}".` +
                  (skipped ? ` ${skipped} size${skipped === 1 ? ' was' : 's were'} deleted since it was saved and ${skipped === 1 ? 'is' : 'are'} skipped.` : '') +
                  (batch.settings.layout ? ' It uses the label setup it was saved with (shown as unsaved).' : ''),
              )
            }}
          />

          <Card title="Preview" subtitle={labels.length ? `${labels.length} labels on ${pages.length} sheet${pages.length === 1 ? '' : 's'}${layoutDirty ? ' · using unsaved setup' : ''}` : undefined}>
            {problem ? (
              <Banner tone="warning" title="The label setup does not fit A4">{problem}</Banner>
            ) : (
              <div className="space-y-4">
                {(pages.length ? pages : [[]]).slice(0, PREVIEW_SHEETS).map((placed, i) => (
                  <div key={i} className="overflow-hidden rounded-md border border-line shadow-card [&_svg]:h-auto [&_svg]:w-full">
                    <LabelSheet layout={draft} placed={placed} guides title={`Preview of sheet ${i + 1}`} />
                  </div>
                ))}
                {pages.length > PREVIEW_SHEETS && <p className="text-xs text-ink/60">Showing the first {PREVIEW_SHEETS} of {pages.length} sheets.</p>}
              </div>
            )}
          </Card>
        </div>

        <LabelSetupPanel
          draft={draft}
          onChange={setDraft}
          canEdit={canEdit}
          isDefault={saved.isDefault}
          dirty={layoutDirty}
          saving={save.isPending}
          saveError={save.error ? save.error.message : resetDefault.error ? resetDefault.error.message : null}
          onSave={() => save.mutate()}
          onReset={() => setDraft(saved.layout)}
          resetting={resetDefault.isPending}
          onResetDefault={() => {
            if (window.confirm('Reset the label setup to the default 65-up A4 sheet (38.1 × 21.2 mm)? Your saved measurements will be removed.')) resetDefault.mutate()
          }}
          onAlignmentTest={() => openPrint('alignment')}
        />
      </div>
    </Page>
  )
}
