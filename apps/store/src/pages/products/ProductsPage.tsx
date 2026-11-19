import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Badge, Banner, Button, ButtonLink, CameraScanButton, Card, DeleteButton, EmptyState, ErrorState, Page, ResponsiveTable, Toolbar, useDebounced } from '@boon/ui'
import { DiscountBadge } from '../../components/DiscountBadge.tsx'
import { ProductDeleteDialog, useCanDelete } from '../../components/StoreDeleteDialogs.tsx'
import { fetchMe, meQueryKey } from '../../lib/api.ts'
import { formatPaise } from '../../lib/format.ts'
import { inventoryQueryKey } from '../../lib/inventory.ts'
import {
  canSeeCost,
  categoriesQueryKey,
  fetchCategories,
  fetchProducts,
  fetchProductSuppliers,
  productsQueryKey,
  suppliersQueryKey,
  WEBSITE_STATUS_LABEL,
  type ProductListItem,
} from '../../lib/products.ts'
import { fieldClass, nextParams, Pagination } from '../inventory/shared.tsx'
import { SendToWebsiteDialog, type SendItem } from './SendToWebsiteDialog.tsx'

const PAGE_SIZE = 25

const websiteBadge = (p: ProductListItem) => (
  <Badge tone={p.websiteStatus === 'LIVE' ? 'success' : p.websiteStatus === 'DRAFT' ? 'info' : 'neutral'}>{WEBSITE_STATUS_LABEL[p.websiteStatus]}</Badge>
)
/** A yyyy-mm-dd day from the URL, or nothing (a hand-edited URL must not send a bad date to the API). */
const validDay = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined)
const sizes = (n: number) => `${n} ${n === 1 ? 'size' : 'sizes'}`

/** Store system product master: the only place products, sizes, SKUs and prices are created and changed. */
export function ProductsPage() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const categoryId = Number(params.get('categoryId')) || undefined
  const supplierId = Number(params.get('supplierId')) || undefined
  const archived = params.get('archived') === 'true'
  const addedFrom = validDay(params.get('addedFrom'))
  const addedTo = validDay(params.get('addedTo'))
  const page = Math.max(1, Number(params.get('page')) || 1)

  const filters = { q: q || undefined, categoryId, supplierId, active: !archived, addedFrom, addedTo, page, pageSize: PAGE_SIZE }
  const products = useQuery({ queryKey: [...productsQueryKey, filters], queryFn: () => fetchProducts(filters), placeholderData: keepPreviousData })
  const categories = useQuery({ queryKey: categoriesQueryKey, queryFn: fetchCategories, staleTime: 60_000 })
  const suppliers = useQuery({ queryKey: suppliersQueryKey, queryFn: fetchProductSuppliers, staleTime: 60_000 })
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const withCost = canSeeCost(me.data?.role)
  const [selected, setSelected] = useState<number[]>([])
  const [sending, setSending] = useState<SendItem[] | null>(null)
  const canDelete = useCanDelete()
  const [deleting, setDeleting] = useState<{ id: number; name: string } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const queryClient = useQueryClient()

  const update = (changes: Record<string, string | undefined>) => {
    setSelected([])
    setParams(nextParams(params, changes))
  }
  // The search box writes to the URL once typing pauses; a camera scan applies at once.
  const [draft, setDraft] = useState(q)
  const settled = useDebounced(draft.trim())
  useEffect(() => {
    if (settled !== q) setParams((p) => nextParams(p, { q: settled || undefined }), { replace: true })
  }, [settled, q, setParams])

  const data = products.data
  const filtered = Boolean(q || categoryId || supplierId || addedFrom || addedTo)
  const toggle = (id: number, on: boolean) => setSelected((s) => (on ? [...s, id] : s.filter((x) => x !== id)))
  const sendSelected = () =>
    setSending(
      (data?.items ?? [])
        .filter((p) => selected.includes(p.id))
        .map((p) => ({ id: p.id, name: p.name, websiteStatus: p.websiteStatus, websiteQty: p.totalStock })),
    )

  return (
    <Page
      title="Products"
      subtitle="Create products with their sizes and prices here, then send stock to the website."
      primaryAction={<ButtonLink to="/products/add" variant="primary" icon="plus">Add product</ButtonLink>}
      secondaryActions={<ButtonLink to="/products/import" variant="secondary" icon="download">Import stock</ButtonLink>}
    >
      {notice && (
        <div className="mb-4">
          <Banner tone="success">{notice}</Banner>
        </div>
      )}
      <Card flush>
        <div className="border-b border-line p-4">
          <Toolbar
            search={draft}
            onSearch={setDraft}
            searchLabel="Search products"
            searchPlaceholder="Name, SKU or barcode"
            activeFilters={(categoryId ? 1 : 0) + (supplierId ? 1 : 0) + (addedFrom || addedTo ? 1 : 0) + (archived ? 1 : 0)}
            onClearFilters={() => update({ categoryId: undefined, supplierId: undefined, addedFrom: undefined, addedTo: undefined, archived: undefined })}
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
                {(suppliers.data?.length ?? 0) > 0 && (
                  <label className="grid gap-1 text-sm sm:flex sm:items-center">
                    <span className="font-medium sm:sr-only">Supplier</span>
                    <select className={fieldClass} value={supplierId ?? ''} onChange={(e) => update({ supplierId: e.target.value || undefined })}>
                      <option value="">All suppliers</option>
                      {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </label>
                )}
                <fieldset className="grid gap-1 text-sm sm:flex sm:items-center sm:gap-2">
                  <legend className="mb-1 font-medium sm:sr-only">Date added</legend>
                  <div className="flex items-center gap-2">
                    <label className="grid flex-1 gap-0.5 sm:flex sm:items-center sm:gap-1">
                      <span className="text-xs text-muted">From</span>
                      <input
                        type="date"
                        className={fieldClass}
                        value={addedFrom ?? ''}
                        max={addedTo}
                        aria-label="Date added from"
                        onChange={(e) => update({ addedFrom: e.target.value || undefined })}
                      />
                    </label>
                    <label className="grid flex-1 gap-0.5 sm:flex sm:items-center sm:gap-1">
                      <span className="text-xs text-muted">To</span>
                      <input
                        type="date"
                        className={fieldClass}
                        value={addedTo ?? ''}
                        min={addedFrom}
                        aria-label="Date added to"
                        onChange={(e) => update({ addedTo: e.target.value || undefined })}
                      />
                    </label>
                  </div>
                </fieldset>
                <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-9">
                  <input type="checkbox" checked={archived} onChange={(e) => update({ archived: e.target.checked ? 'true' : undefined })} />
                  Show archived
                </label>
              </>
            }
            actions={
              <>
                <CameraScanButton
                  onScan={(code) => {
                    setDraft(code)
                    update({ q: code })
                  }}
                />
                {!archived && (
                  <Button variant="primary" disabled={selected.length === 0} onClick={sendSelected}>
                    Send {selected.length > 0 ? selected.length : ''} to website
                  </Button>
                )}
              </>
            }
          />
        </div>

        {products.isError && !data ? (
          <ErrorState onRetry={() => products.refetch()} />
        ) : data && data.items.length === 0 ? (
          <EmptyState
            heading={filtered ? 'No products match these filters' : archived ? 'No archived products' : 'No products yet'}
            action={filtered || archived ? undefined : <ButtonLink to="/products/add" variant="primary">Add product</ButtonLink>}
          >
            {filtered ? 'Try a different search or clear the filters.' : archived ? 'Archived products appear here.' : 'Add your first product with its sizes and prices.'}
          </EmptyState>
        ) : (
          <ResponsiveTable
            label="Products"
            rows={data?.items}
            rowKey={(p) => p.id}
            loading={products.isPending}
            stale={products.isPlaceholderData}
            rowHref={(p) => `/products/${p.id}`}
            columns={[
              {
                id: 'name',
                header: 'Product',
                cell: (p) => (
                  <>
                    {p.name}
                    <span className="block text-xs font-normal text-muted">{sizes(p.variantCount)}</span>
                  </>
                ),
              },
              {
                id: 'category',
                header: 'Category',
                cell: (p) => (
                  <>
                    {p.category.name}
                    {p.supplier && <span className="block text-xs text-ink/60">{p.supplier.name}</span>}
                  </>
                ),
              },
              {
                id: 'price',
                header: 'Price',
                numeric: true,
                cell: (p) => (
                  <>
                    {formatPaise(p.price)}
                    {p.mrp > p.price && <div className="text-xs text-ink/50 line-through">{formatPaise(p.mrp)}</div>}
                    <DiscountBadge mrp={p.mrp} price={p.price} />
                  </>
                ),
              },
              ...(withCost
                ? [
                    {
                      id: 'cost',
                      header: 'Cost',
                      numeric: true,
                      cell: (p: ProductListItem) => (p.costPrice != null ? formatPaise(p.costPrice) : '—'),
                    },
                  ]
                : []),
              {
                id: 'stock',
                header: 'Stock by location',
                cell: (p) => (
                  <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {p.stock.filter((s) => s.qty !== 0).map((s) => (
                      <li key={s.locationId}>
                        <span className="text-muted">{s.name}</span> <span className="font-medium tabular-nums">{s.qty}</span>
                      </li>
                    ))}
                    {p.stock.every((s) => s.qty === 0) && <li className="text-ink/50">No stock</li>}
                  </ul>
                ),
              },
              { id: 'added', header: 'Stock added', numeric: true, cell: (p) => p.stockAdded },
              {
                id: 'web',
                header: 'Website qty',
                numeric: true,
                cell: (p) => (
                  <>
                    {p.totalStock}
                    <div className="text-xs text-muted">{p.websiteReserve === 0 ? 'Full stock online' : `${p.websiteReserve} kept back`}</div>
                  </>
                ),
              },
              { id: 'status', header: 'Website', cell: websiteBadge },
            ]}
            card={{
              primary: (p) => p.name,
              secondary: (p) => `${p.category.name} · ${sizes(p.variantCount)} · ${p.totalStock} online`,
              trailing: (p) => (
                <>
                  <span className="font-semibold">{formatPaise(p.price)}</span>
                  {websiteBadge(p)}
                </>
              ),
            }}
            rowActions={
              archived && !canDelete
                ? undefined
                : (p) => (
                    <div className="flex items-center justify-end gap-1">
                      {!archived && (
                        <label className="inline-flex size-11 items-center justify-center">
                          <input type="checkbox" aria-label={`Select ${p.name}`} checked={selected.includes(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />
                        </label>
                      )}
                      {canDelete && <DeleteButton name={p.name} onClick={() => setDeleting({ id: p.id, name: p.name })} />}
                    </div>
                  )
            }
            rowActionsLabel={canDelete ? (archived ? 'Delete' : 'Select or delete') : 'Select'}
          />
        )}
        {data && <Pagination page={page} total={data.total} pageSize={data.pageSize} noun="products" onPage={(n) => update({ page: String(n) })} />}
      </Card>
      <ProductDeleteDialog
        product={deleting}
        onClose={() => setDeleting(null)}
        onDone={(outcome) => {
          setNotice(`${deleting?.name ?? 'Product'} ${outcome === 'deleted' ? 'deleted' : 'archived'}.`)
          setSelected((s) => s.filter((id) => id !== deleting?.id))
          setDeleting(null)
          void queryClient.invalidateQueries({ queryKey: productsQueryKey })
          void queryClient.invalidateQueries({ queryKey: inventoryQueryKey })
        }}
      />
      <SendToWebsiteDialog
        open={sending !== null}
        products={sending ?? []}
        onClose={() => {
          setSending(null)
          setSelected([])
        }}
      />
    </Page>
  )
}
