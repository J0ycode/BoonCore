import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Badge, Banner, Button, Card, controlClass, DeleteButton, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { ProductDeleteDialog, useCanDelete } from '../../components/ProductDeleteDialog.tsx'
import { Thumb } from '../../components/Thumb.tsx'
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

  const onSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    update({ q: String(new FormData(e.currentTarget).get('q') ?? '').trim() || undefined })
  }

  const data = products.data
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const filtered = Boolean(q || categoryId || lowStock)
  const isOwner = useCanDelete()
  const queryClient = useQueryClient()
  const [deleting, setDeleting] = useState<{ id: number; name: string } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const status = useMutation({
    mutationFn: ({ product, to }: { product: ProductListItem; to: WebsiteStatus }) => setWebsiteStatus(product.id, to),
    onSuccess: async (_data, { product, to }) => {
      setNotice(`${product.name} is now ${WEBSITE_STATUS_LABEL[to].toLowerCase()}.`)
      await queryClient.invalidateQueries({ queryKey: productsQueryKey })
    },
  })

  return (
    <Page
      title="Products"
      subtitle="Products, sizes and prices come from the store system, and website stock is pooled from the store and shops. Accept products here, add photos and details in To be processed, then publish."
    >
      {notice && <div className="mb-4"><Banner tone="success">{notice}</Banner></div>}
      <nav aria-label="Product views" className="mb-4 flex flex-wrap gap-2">
        {PRODUCT_TABS.map((t) => {
          const n = counts.data?.[t.count]
          const current = tab === t.id
          return (
            <button
              key={t.id}
              type="button"
              aria-current={current ? 'page' : undefined}
              onClick={() => openTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 ${
                current ? 'border-ink bg-ink text-white' : 'border-line bg-white text-ink hover:bg-mist'
              }`}
            >
              {t.label}
              {n !== undefined && (t.id === 'from-store'
                ? n > 0 && <Badge tone="attention">{n}</Badge>
                : <span className="tabular-nums opacity-70">{n}</span>)}
            </button>
          )
        })}
      </nav>
      {status.isError && (
        <div className="mb-4">
          <Banner title="Status not changed">{status.error instanceof Error ? status.error.message : 'Try again.'}</Banner>
        </div>
      )}
      <Card flush>
        {tab === 'from-store' ? (
          <FromStorePanel onNotice={setNotice} />
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
              <form role="search" onSubmit={onSearch} className="flex min-w-64 flex-1 gap-2">
                <label htmlFor="product-search" className="sr-only">Search products</label>
                <input
                  id="product-search"
                  name="q"
                  type="search"
                  key={q}
                  defaultValue={q}
                  placeholder="Search by name, SKU or barcode"
                  className={`${fieldClass} flex-1`}
                />
                <Button type="submit">Search</Button>
              </form>
              <label className="text-sm">
                <span className="sr-only">Category</span>
                <select
                  className={fieldClass}
                  value={categoryId ?? ''}
                  onChange={(e) => update({ categoryId: e.target.value || undefined })}
                >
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
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={Boolean(lowStock)}
                  onChange={(e) => update({ lowStock: e.target.checked ? 'true' : undefined })}
                />
                Low website stock
              </label>
            </div>

            {products.isPending ? (
              <LoadingState label="Loading products…" />
            ) : products.isError ? (
              <ErrorState onRetry={() => products.refetch()} />
            ) : data && data.items.length === 0 ? (
              <EmptyState heading={filtered ? 'No products match these filters' : 'No products here yet'}>
                {filtered ? 'Try a different search or clear the filters.' : 'Products arrive from the store system through the From store tab.'}
              </EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Products</caption>
                  <thead className="border-b border-line bg-mist/70 text-xs font-semibold text-ink/70">
                    <tr>
                      <th scope="col" className="px-4 py-2"><span className="sr-only">Image</span></th>
                      <th scope="col" className="px-4 py-2">Product</th>
                      <th scope="col" className="px-4 py-2">Status</th>
                      <th scope="col" className="px-4 py-2">Category</th>
                      <th scope="col" className="px-4 py-2 text-right">Price</th>
                      <th scope="col" className="px-4 py-2 text-right">Website stock</th>
                      <th scope="col" className="px-2 py-2"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data?.items.map((p) => (
                      <tr key={p.id} className="border-b border-ink/5 last:border-0 hover:bg-mist/60">
                        <td className="px-4 py-2">
                          {p.thumbnail ? (
                            <Thumb url={p.thumbnail.url} variants={p.thumbnail.variants} alt="" loading="lazy" className="size-10 rounded-md border border-line object-cover" />
                          ) : (
                            <div className="size-10 rounded-md border border-dashed border-line-strong bg-mist" aria-hidden="true" />
                          )}
                        </td>
                        <td className="px-4 py-2">
                          <Link to={`/products/${p.id}`} className="font-medium text-ink hover:underline">{p.name}</Link>
                          <div className="text-xs text-ink/60">{p.variantCount} {p.variantCount === 1 ? 'size' : 'sizes'} · {reserveLabel(p.websiteReserve)}</div>
                        </td>
                        <td className="px-4 py-2">
                          {p.isActive ? (
                            <Badge tone={statusTone[p.websiteStatus]}>{WEBSITE_STATUS_LABEL[p.websiteStatus]}</Badge>
                          ) : (
                            <Badge tone="neutral">Archived</Badge>
                          )}
                        </td>
                        <td className="px-4 py-2 text-ink/80">{p.category.name}</td>
                        <td className="px-4 py-2 text-right tabular-nums">
                          {formatPaise(p.price)}
                          {p.mrp > p.price && (
                            <div className="text-xs text-ink/50">
                              <span className="line-through">{formatPaise(p.mrp)}</span> · {discountPercent(p.price, p.mrp)}% off
                            </div>
                          )}
                        </td>
                        <td className={`px-4 py-2 text-right tabular-nums ${p.totalStock === 0 ? 'text-critical' : ''}`}>
                          {p.totalStock}
                          {p.webLowStock && <div><Badge tone="warning">Low stock</Badge></div>}
                        </td>
                        <td className="px-2 py-1">
                          <div className="flex items-center justify-end gap-2">
                            {p.isActive && (
                              <Button
                                size="sm"
                                disabled={status.isPending}
                                onClick={() => status.mutate({ product: p, to: p.websiteStatus === 'LIVE' ? 'DRAFT' : 'LIVE' })}
                              >
                                {p.websiteStatus === 'LIVE' ? 'Unpublish' : 'Publish'}
                              </Button>
                            )}
                            {isOwner && <DeleteButton name={p.name} onClick={() => setDeleting({ id: p.id, name: p.name })} />}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
