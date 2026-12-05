import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Badge, Banner, Button, Card, controlClass, DeleteButton, Dialog, EmptyState, ErrorState, Page, ResponsiveTable, Tabs, Toolbar, useDebounced } from '@boon/ui'
import { ProductDeleteDialog, useCanDelete } from '../../components/ProductDeleteDialog.tsx'
import { Thumb } from '../../components/Thumb.tsx'
import { WebCategorySelect } from '../../components/WebCategorySelect.tsx'
import { formatPaise } from '../../lib/format.ts'
import { discountPercent, fetchPipelineCounts, pipelineQueryKey, PRODUCT_TABS, reserveLabel, tabFilter, tabFromParam, type ProductsTab } from '../../lib/pipeline.ts'
import {
  categoriesQueryKey,
  fetchCategories,
  fetchProducts,
  productsQueryKey,
  setWebsiteStatus,
  WEBSITE_STATUS_LABEL,
  type ProductListItem,
  type WebsiteStatus,
} from '../../lib/products.ts'
import { FromStorePanel } from './FromStorePanel.tsx'

const PAGE_SIZE = 25
const fieldClass = controlClass

const statusTone: Record<WebsiteStatus, 'success' | 'info' | 'neutral'> = { LIVE: 'success', DRAFT: 'info', NOT_LISTED: 'neutral' }

/**
 * The website admin's one Products section: stock the store sends (From store) and the website listing by status.
 * Products, sizes and prices are created in the store system; this page handles website content and publishing.
 */
export function ProductsListPage() {
  const [params, setParams] = useSearchParams()
  const counts = useQuery({ queryKey: [...pipelineQueryKey, 'counts'], queryFn: fetchPipelineCounts })
  const tabParam = params.get('tab')
  const tab = tabFromParam(tabParam, counts.data?.pending ?? 0)
  const q = params.get('q') ?? ''
  const categoryId = Number(params.get('categoryId')) || undefined
  const lowStock = params.get('lowStock') === 'true' || undefined
  const page = Math.max(1, Number(params.get('page')) || 1)

  const filters = { q: q || undefined, categoryId, lowStock, page, pageSize: PAGE_SIZE, ...(tab === 'from-store' ? {} : tabFilter(tab)) }
  const products = useQuery({
    queryKey: [...productsQueryKey, filters],
    queryFn: () => fetchProducts(filters),
    // Without a tab in the URL the default depends on the pending count, so wait for it.
    enabled: tab !== 'from-store' && !(tabParam === null && counts.isPending),
    placeholderData: keepPreviousData,
  })
  const categories = useQuery({ queryKey: categoriesQueryKey, queryFn: fetchCategories, staleTime: 60_000 })

  const update = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    if (!('page' in changes)) next.delete('page')
    setParams(next)
  }

  const openTab = (id: ProductsTab) => setParams(new URLSearchParams({ tab: id }))

  // The search box writes to the URL once typing pauses, so each keystroke does not hit the API.
  const [draft, setDraft] = useState(q)
  const settled = useDebounced(draft.trim())
  useEffect(() => {
    if (settled === q) return
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        if (settled) next.set('q', settled)
        else next.delete('q')
        next.delete('page')
        return next
      },
      { replace: true },
    )
  }, [settled, q, setParams])

  const data = products.data
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const filtered = Boolean(q || categoryId || lowStock)
  const isOwner = useCanDelete()
  const queryClient = useQueryClient()
  const [deleting, setDeleting] = useState<{ id: number; name: string } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // Publishing a product with no website category asks for one in the same step.
  const [publishing, setPublishing] = useState<ProductListItem | null>(null)
  const [publishCategory, setPublishCategory] = useState<number | ''>('')

  const status = useMutation({
    mutationFn: ({ product, to, websiteCategoryId }: { product: ProductListItem; to: WebsiteStatus; websiteCategoryId?: number }) =>
      setWebsiteStatus(product.id, to, websiteCategoryId),
    onSuccess: async (_data, { product, to }) => {
      setPublishing(null)
      setNotice(`${product.name} is now ${WEBSITE_STATUS_LABEL[to].toLowerCase()}.`)
      await queryClient.invalidateQueries({ queryKey: productsQueryKey })
    },
  })
  const statusBadge = (p: ProductListItem) =>
    p.isActive ? <Badge tone={statusTone[p.websiteStatus]}>{WEBSITE_STATUS_LABEL[p.websiteStatus]}</Badge> : <Badge tone="neutral">Archived</Badge>
  const thumb = (p: ProductListItem) =>
    p.thumbnail ? (
      <Thumb url={p.thumbnail.url} variants={p.thumbnail.variants} alt="" loading="lazy" className="size-10 shrink-0 rounded-md border border-line object-cover" />
    ) : (
      <div className="size-10 shrink-0 rounded-md border border-dashed border-line-strong bg-mist" aria-hidden="true" />
    )

  return (
    <Page
      title="Products"
      subtitle="Products, sizes and prices come from the store system, and website stock is pooled from the store and shops. Accept products here, add photos and details in To be processed, then publish."
      tabs={
        <Tabs
          label="Product views"
          items={PRODUCT_TABS.map((t) => ({ id: t.id, label: t.label, count: counts.data?.[t.count] }))}
          value={tab}
          onChange={openTab}
        />
      }
    >
      {notice && <Banner tone="success">{notice}</Banner>}
      {status.isError && <Banner title="Status not changed">{status.error instanceof Error ? status.error.message : 'Try again.'}</Banner>}
      <Card flush>
        {tab === 'from-store' ? (
          <FromStorePanel onNotice={setNotice} />
        ) : (
          <>
            <div className="border-b border-line p-4">
              <Toolbar
                search={draft}
                onSearch={setDraft}
                searchLabel="Search products"
                searchPlaceholder="Name, SKU or barcode"
                activeFilters={(categoryId ? 1 : 0) + (lowStock ? 1 : 0)}
                onClearFilters={() => update({ categoryId: undefined, lowStock: undefined })}
                filters={
                  <>
                    <label className="grid gap-1 text-sm sm:flex sm:items-center">
                      <span className="font-medium sm:sr-only">Category</span>
                      <select className={fieldClass} value={categoryId ?? ''} onChange={(e) => update({ categoryId: e.target.value || undefined })}>
                        <option value="">All categories</option>
                        {categories.data?.map((root) => (
                          <optgroup key={root.id} label={root.name}>
                            <option value={root.id}>All {root.name}</option>
                            {root.children.map((c) => (
                              <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </label>
                    <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-9">
                      <input type="checkbox" checked={Boolean(lowStock)} onChange={(e) => update({ lowStock: e.target.checked ? 'true' : undefined })} />
                      Low website stock
                    </label>
                  </>
                }
              />
            </div>

            {products.isError && !data ? (
              <ErrorState onRetry={() => products.refetch()} />
            ) : data && data.items.length === 0 ? (
              <EmptyState heading={filtered ? 'No products match these filters' : 'No products here yet'}>
                {filtered ? 'Try a different search or clear the filters.' : 'Products arrive from the store system through the From store tab.'}
              </EmptyState>
            ) : (
              <ResponsiveTable
                label="Products"
                rows={data?.items}
                rowKey={(p) => p.id}
                loading={products.isPending || (tabParam === null && counts.isPending)}
                stale={products.isPlaceholderData}
                rowHref={(p) => `/products/${p.id}`}
                columns={[
                  {
                    id: 'product',
                    header: 'Product',
                    cell: (p) => (
                      <span className="flex items-center gap-3">
                        {thumb(p)}
                        <span className="min-w-0">
                          {p.name}
                          <span className="block text-xs font-normal text-muted">{p.variantCount} {p.variantCount === 1 ? 'size' : 'sizes'} · {reserveLabel(p.websiteReserve)}</span>
                        </span>
                      </span>
                    ),
                  },
                  { id: 'status', header: 'Status', cell: statusBadge },
                  { id: 'category', header: 'Category', cell: (p) => p.category.name },
                  {
                    id: 'price',
                    header: 'Price',
                    numeric: true,
                    cell: (p) => (
                      <>
                        {formatPaise(p.price)}
                        {p.mrp > p.price && (
                          <div className="text-xs text-ink/50">
                            <span className="line-through">{formatPaise(p.mrp)}</span> · {discountPercent(p.price, p.mrp)}% off
                          </div>
                        )}
                      </>
                    ),
                  },
                  {
                    id: 'stock',
                    header: 'Website stock',
                    numeric: true,
                    cell: (p) => (
                      <span className={p.totalStock === 0 ? 'text-critical' : undefined}>
                        {p.totalStock}
                        {p.webLowStock && <span className="block"><Badge tone="warning">Low stock</Badge></span>}
                      </span>
                    ),
                  },
                ]}
                card={{
                  primary: (p) => p.name,
                  secondary: (p) => `${p.category.name} · ${p.totalStock} in website stock${p.webLowStock ? ' (low)' : ''}`,
                  trailing: (p) => (
                    <>
                      <span className="font-semibold">{formatPaise(p.price)}</span>
                      {statusBadge(p)}
                    </>
                  ),
                }}
                rowActions={(p) => (
                  <div className="flex items-center justify-end gap-2">
                    {p.isActive && (
                      <Button
                        size="sm"
                        disabled={status.isPending}
                        aria-label={`${p.websiteStatus === 'LIVE' ? 'Unpublish' : 'Publish'} ${p.name}`}
                        onClick={() => {
                          if (p.websiteStatus !== 'LIVE' && p.websiteCategoryId === null) {
                            status.reset()
                            setPublishCategory('')
                            setPublishing(p)
                          } else status.mutate({ product: p, to: p.websiteStatus === 'LIVE' ? 'DRAFT' : 'LIVE' })
                        }}
                      >
                        {p.websiteStatus === 'LIVE' ? 'Unpublish' : 'Publish'}
                      </Button>
                    )}
                    {isOwner && <DeleteButton name={p.name} onClick={() => setDeleting({ id: p.id, name: p.name })} />}
                  </div>
                )}
                rowActionsLabel="Publish or delete"
              />
            )}

            {data && data.total > data.pageSize && (
              <nav aria-label="Pagination" className="flex items-center justify-between border-t border-line px-4 py-3 text-sm">
                <span className="text-ink/60">Page {page} of {lastPage} · {data.total} products</span>
                <div className="flex gap-2">
                  <Button disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>Previous</Button>
                  <Button disabled={page >= lastPage} onClick={() => update({ page: String(page + 1) })}>Next</Button>
                </div>
              </nav>
            )}
          </>
        )}
      </Card>
      <Dialog open={publishing !== null} title={`Publish ${publishing?.name ?? ''}`} onClose={() => setPublishing(null)}>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (publishing && publishCategory !== '') status.mutate({ product: publishing, to: 'LIVE', websiteCategoryId: publishCategory })
          }}
        >
          <p className="text-sm">Pick the website category this product is shown under. Its store category is not used on the website.</p>
          <WebCategorySelect label="Website category" value={publishCategory} onChange={setPublishCategory} />
          {status.isError && <Banner title="Not published">{status.error instanceof Error ? status.error.message : 'Something went wrong. Try again.'}</Banner>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPublishing(null)}>Cancel</Button>
            <Button type="submit" disabled={publishCategory === ''} loading={status.isPending} loadingLabel="Publishing…">Publish</Button>
          </div>
        </form>
      </Dialog>
      <ProductDeleteDialog
        product={deleting}
        onClose={() => setDeleting(null)}
        onDone={(outcome) => {
          setNotice(`${deleting?.name ?? 'Product'} ${outcome === 'deleted' ? 'deleted' : 'archived'}.`)
          void queryClient.invalidateQueries({ queryKey: productsQueryKey })
        }}
      />
    </Page>
  )
}
