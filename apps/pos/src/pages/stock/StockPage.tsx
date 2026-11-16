import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useDeferredValue, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Badge, Banner, Button, CameraScanButton, Card, EmptyState, ErrorState, LoadingState, Page, Pagination, Tabs } from '@boon/ui'
import { useShop } from '../../components/Layout.tsx'
import { errorMessage, fieldClass } from '../../lib/forms.ts'
import {
  fetchOverview,
  fetchShopLevels,
  fetchStockCategories,
  stockKey,
  stockTab,
  suggestedQty,
  type ShopLevel,
  type StockTab,
} from '../../lib/stock.ts'
import { IncomingPanel, PicksPanel, RequestsPanel, ReturnsPanel, type DraftLine } from './panels.tsx'

function StockList({ shopId, draft, onRequest }: { shopId: number; draft: Record<number, DraftLine>; onRequest: (level: ShopLevel) => void }) {
  const [q, setQ] = useState('')
  const [categoryId, setCategoryId] = useState<number | undefined>()
  const [lowOnly, setLowOnly] = useState(false)
  const [page, setPage] = useState(1)
  const search = useDeferredValue(q.trim())
  const categories = useQuery({ queryKey: ['pos', 'stock-categories'], queryFn: fetchStockCategories, staleTime: 300_000 })
  const levels = useQuery({
    queryKey: [...stockKey(shopId), 'levels', search, categoryId, lowOnly, page],
    queryFn: () => fetchShopLevels(shopId, { q: search, categoryId, lowOnly, page }),
    placeholderData: keepPreviousData,
  })
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    setPage(1)
  }

  return (
    <div className="space-y-4">
      <form role="search" onSubmit={(e) => e.preventDefault()} className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block font-medium">Product, SKU or barcode</span>
          <input type="search" value={q} onChange={(e) => reset(setQ)(e.target.value)} className={`${fieldClass} w-72 py-2.5 text-base`} />
        </label>
        <CameraScanButton size="lg" onScan={(code) => reset(setQ)(code)} />
        <label className="text-sm">
          <span className="mb-1 block font-medium">Category</span>
          <select
            value={categoryId ?? ''}
            onChange={(e) => reset(setCategoryId)(e.target.value ? Number(e.target.value) : undefined)}
            className={`${fieldClass} min-h-11 py-2.5 text-base`}
          >
            <option value="">All</option>
            {categories.data?.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={lowOnly} onChange={(e) => reset(setLowOnly)(e.target.checked)} className="size-5" />
          Low stock only
        </label>
      </form>
      <Card flush>
        {levels.isPending && <LoadingState />}
        {levels.isError && <ErrorState onRetry={() => levels.refetch()} />}
        {levels.data?.items.length === 0 && (
          <EmptyState heading="No stock found">{search || categoryId || lowOnly ? 'Nothing matches these filters.' : 'This shop has no stock on record yet.'}</EmptyState>
        )}
        {levels.data && levels.data.items.length > 0 && (
          <table className="w-full text-sm" aria-busy={levels.isFetching}>
            <thead className="border-b border-line text-left text-ink/60">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">Product</th>
                <th scope="col" className="px-4 py-2 font-medium">Size</th>
                <th scope="col" className="px-4 py-2 font-medium">SKU / barcode</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">On hand</th>
                <th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink/5">
              {levels.data.items.map((level) => (
                <tr key={level.id}>
                  <td className="px-4 py-2">
                    <span className="block font-medium">{level.variant.product.name}</span>
                    <span className="block text-xs text-ink/60">{level.variant.product.category.name}</span>
                  </td>
                  <td className="px-4 py-2">{level.variant.label}</td>
                  <td className="px-4 py-2 font-mono text-xs">
                    {level.variant.sku}
                    {level.variant.barcode && <span className="block text-ink/60">{level.variant.barcode}</span>}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    <span className="font-semibold">{level.quantity}</span>
                    {level.low && <span className="ml-2"><Badge tone="warning">Low</Badge></span>}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <Button
                      size="lg"
                      aria-label={`Request more of ${level.variant.product.name} ${level.variant.label}`}
                      disabled={!!draft[level.variant.id]}
                      onClick={() => onRequest(level)}
                    >
                      {draft[level.variant.id] ? 'Added' : 'Request'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {levels.data && <Pagination page={page} total={levels.data.total} pageSize={levels.data.pageSize} noun="sizes" onPage={setPage} />}
    </div>
  )
}

export function StockPage() {
  const shop = useShop()
  const [params, setParams] = useSearchParams()
  const tab = stockTab(params.get('tab'))
  const [draft, setDraft] = useState<Record<number, DraftLine>>({})
  const overview = useQuery({ queryKey: [...stockKey(shop.id), 'overview'], queryFn: () => fetchOverview(shop.id), refetchInterval: 60_000 })
  const setTab = (next: StockTab) => setParams(next === 'stock' ? {} : { tab: next }, { replace: true })

  const addToDraft = (levels: ShopLevel[]) =>
    setDraft((cur) => {
      const next = { ...cur }
      for (const l of levels) if (!next[l.variant.id]) next[l.variant.id] = { variant: l.variant, qty: suggestedQty(l) }
      return next
    })
  const prefill = useMutation({
    mutationFn: () => fetchShopLevels(shop.id, { lowOnly: true, page: 1 }),
    onSuccess: (data) => addToDraft(data.items),
  })

  const counts = overview.data
  return (
    <Page title="Stock" subtitle={shop.name}>
      <Tabs
        label="Stock sections"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'stock', label: 'This shop' },
          { id: 'incoming', label: 'Incoming', count: counts?.incoming },
          { id: 'send', label: 'To send', count: counts?.toSend },
          { id: 'picks', label: 'Website picks', count: counts?.picks },
          { id: 'requests', label: 'My requests', count: Object.keys(draft).length || counts?.requests },
        ]}
      />
      {prefill.isError && <Banner>{errorMessage(prefill.error)}</Banner>}
      {tab === 'stock' && <StockList shopId={shop.id} draft={draft} onRequest={(level) => addToDraft([level])} />}
      {tab === 'incoming' && <IncomingPanel shop={shop} />}
      {tab === 'send' && <ReturnsPanel shop={shop} />}
      {tab === 'picks' && <PicksPanel shop={shop} />}
      {tab === 'requests' && (
        <RequestsPanel shop={shop} draft={draft} onDraftChange={setDraft} onPrefill={() => prefill.mutate()} prefilling={prefill.isPending} />
      )}
    </Page>
  )
}
