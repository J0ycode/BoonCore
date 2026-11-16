import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useDeferredValue, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Badge, Banner, Button, CameraScanButton, Card, EmptyState, Page, Pagination, ResponsiveTable, Tabs, Toolbar } from '@boon/ui'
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
    // Shop stock moves with every sale; never show a cached count as current.
    staleTime: 0,
  })
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    setPage(1)
  }

  return (
    <Card flush>
      <div className="border-b border-line p-4">
        <Toolbar
          search={q}
          onSearch={reset(setQ)}
          searchLabel="Search stock"
          searchPlaceholder="Product, SKU or barcode"
          activeFilters={(categoryId ? 1 : 0) + (lowOnly ? 1 : 0)}
          onClearFilters={() => {
            reset(setCategoryId)(undefined)
            reset(setLowOnly)(false)
          }}
          filters={
            <>
              <label className="grid gap-1 text-sm sm:flex sm:items-center">
                <span className="font-medium sm:sr-only">Category</span>
                <select value={categoryId ?? ''} onChange={(e) => reset(setCategoryId)(e.target.value ? Number(e.target.value) : undefined)} className={fieldClass}>
                  <option value="">All categories</option>
                  {categories.data?.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </label>
              <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
                <input type="checkbox" checked={lowOnly} onChange={(e) => reset(setLowOnly)(e.target.checked)} />
                Low stock only
              </label>
            </>
          }
          actions={<CameraScanButton onScan={(code) => reset(setQ)(code)} />}
        />
      </div>
      {levels.data?.items.length === 0 ? (
        <EmptyState heading="No stock found">{search || categoryId || lowOnly ? 'Nothing matches these filters.' : 'This shop has no stock on record yet.'}</EmptyState>
      ) : (
        <ResponsiveTable
          label="Stock in this shop"
          rows={levels.data?.items}
          rowKey={(level) => level.id}
          loading={levels.isPending}
          error={levels.isError}
          onRetry={() => levels.refetch()}
          stale={levels.isPlaceholderData}
          columns={[
            {
              id: 'product',
              header: 'Product',
              cell: (level) => (
                <>
                  <span className="block font-medium">{level.variant.product.name}</span>
                  <span className="block text-xs text-muted">{level.variant.product.category.name}</span>
                </>
              ),
            },
            { id: 'size', header: 'Size', cell: (level) => level.variant.label },
            {
              id: 'sku',
              header: 'SKU / barcode',
              cell: (level) => (
                <span className="font-mono text-xs">
                  {level.variant.sku}
                  {level.variant.barcode && <span className="block text-muted">{level.variant.barcode}</span>}
                </span>
              ),
            },
            {
              id: 'qty',
              header: 'On hand',
              numeric: true,
              cell: (level) => (
                <>
                  <span className="font-semibold">{level.quantity}</span>
                  {level.low && <span className="ml-2"><Badge tone="warning">Low</Badge></span>}
                </>
              ),
            },
          ]}
          card={{
            primary: (level) => `${level.variant.product.name} · ${level.variant.label}`,
            secondary: (level) => `${level.variant.sku}${level.variant.barcode ? ` · ${level.variant.barcode}` : ''}`,
            trailing: (level) => (
              <>
                <span className="font-semibold">{level.quantity} on hand</span>
                {level.low && <Badge tone="warning">Low</Badge>}
              </>
            ),
          }}
          rowActions={(level) => (
            <Button
              size="sm"
              aria-label={`Request more of ${level.variant.product.name} ${level.variant.label}`}
              disabled={!!draft[level.variant.id]}
              onClick={() => onRequest(level)}
            >
              {draft[level.variant.id] ? 'Added' : 'Request'}
            </Button>
          )}
          rowActionsLabel="Request"
        />
      )}
      {levels.data && <Pagination page={page} total={levels.data.total} pageSize={levels.data.pageSize} noun="sizes" onPage={setPage} />}
    </Card>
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
