import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Badge, Button, ButtonLink, CameraScanButton, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { DiscountBadge } from '../../components/DiscountBadge.tsx'
import { formatPaise } from '../../lib/format.ts'
import {
  categoriesQueryKey,
  fetchCategories,
  fetchProducts,
  productsQueryKey,
  WEBSITE_STATUS_LABEL,
} from '../../lib/products.ts'
import { fieldClass, nextParams, Pagination } from '../inventory/shared.tsx'
import { SendToWebsiteDialog, type SendItem } from './SendToWebsiteDialog.tsx'

const PAGE_SIZE = 25

/** Store system product master: the only place products, sizes, SKUs and prices are created and changed. */
export function ProductsPage() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const categoryId = Number(params.get('categoryId')) || undefined
  const archived = params.get('archived') === 'true'
  const page = Math.max(1, Number(params.get('page')) || 1)

  const filters = { q: q || undefined, categoryId, active: !archived, page, pageSize: PAGE_SIZE }
  const products = useQuery({ queryKey: [...productsQueryKey, filters], queryFn: () => fetchProducts(filters), placeholderData: keepPreviousData })
  const categories = useQuery({ queryKey: categoriesQueryKey, queryFn: fetchCategories, staleTime: 60_000 })
  const [selected, setSelected] = useState<number[]>([])
  const [sending, setSending] = useState<SendItem[] | null>(null)

  const update = (changes: Record<string, string | undefined>) => {
    setSelected([])
    setParams(nextParams(params, changes))
  }
  const onSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    update({ q: String(new FormData(e.currentTarget).get('q') ?? '').trim() || undefined })
  }

  const data = products.data
  const filtered = Boolean(q || categoryId)
  const toggle = (id: number, on: boolean) => setSelected((s) => (on ? [...s, id] : s.filter((x) => x !== id)))

  return (
    <Page
      title="Products"
      subtitle="Create products with their sizes and prices here, then send stock to the website."
      primaryAction={<ButtonLink to="/products/new" variant="primary">Add product</ButtonLink>}
    >
      <Card flush>
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
          <form role="search" onSubmit={onSearch} className="flex min-w-64 flex-1 gap-2">
            <label htmlFor="store-product-search" className="sr-only">Search products</label>
            <input id="store-product-search" name="q" type="search" key={q} defaultValue={q} placeholder="Search by name, SKU or barcode" className={`${fieldClass} flex-1`} />
            <Button type="submit">Search</Button>
            <CameraScanButton onScan={(code) => update({ q: code })} />
          </form>
          <label className="text-sm">
            <span className="sr-only">Category</span>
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
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={archived} onChange={(e) => update({ archived: e.target.checked ? 'true' : undefined })} />
            Show archived
          </label>
          {!archived && (
            <Button
              variant="primary"
              disabled={selected.length === 0}
              onClick={() =>
                setSending(
                  (data?.items ?? [])
                    .filter((p) => selected.includes(p.id))
                    .map((p) => ({ id: p.id, name: p.name, websiteStatus: p.websiteStatus, websiteQty: p.totalStock })),
                )
              }
            >
              Send {selected.length > 0 ? selected.length : ''} to website
            </Button>
          )}
        </div>

        {products.isPending ? (
          <LoadingState label="Loading products…" />
        ) : products.isError ? (
          <ErrorState onRetry={() => products.refetch()} />
        ) : data && data.items.length === 0 ? (
          <EmptyState
            heading={filtered ? 'No products match these filters' : archived ? 'No archived products' : 'No products yet'}
            action={filtered || archived ? undefined : <ButtonLink to="/products/new" variant="primary">Add product</ButtonLink>}
          >
            {filtered ? 'Try a different search or clear the filters.' : archived ? 'Archived products appear here.' : 'Add your first product with its sizes and prices.'}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Products</caption>
              <thead className="border-b border-line bg-mist/70 text-xs font-semibold text-ink/70">
                <tr>
                  {!archived && <th scope="col" className="w-10 px-4 py-2"><span className="sr-only">Select</span></th>}
                  <th scope="col" className="px-4 py-2">Product</th>
                  <th scope="col" className="px-4 py-2">Category</th>
                  <th scope="col" className="px-4 py-2 text-right">Price</th>
                  <th scope="col" className="px-4 py-2">Stock by location</th>
                  <th scope="col" className="px-4 py-2 text-right">Stock added</th>
                  <th scope="col" className="px-4 py-2 text-right">Website qty</th>
                  <th scope="col" className="px-4 py-2">Website</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((p) => (
                  <tr key={p.id} className="border-b border-ink/5 last:border-0 hover:bg-mist/60">
                    {!archived && (
                      <td className="px-4 py-2">
                        <input type="checkbox" aria-label={`Select ${p.name}`} checked={selected.includes(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />
                      </td>
                    )}
                    <td className="px-4 py-2">
                      <Link to={`/products/${p.id}`} className="font-medium text-ink hover:underline">{p.name}</Link>
                      <div className="text-xs text-ink/60">{p.variantCount} {p.variantCount === 1 ? 'size' : 'sizes'}</div>
                    </td>
                    <td className="px-4 py-2 text-ink/80">{p.category.name}</td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatPaise(p.price)}
                      {p.mrp > p.price && <div className="text-xs text-ink/50 line-through">{formatPaise(p.mrp)}</div>}
                      <DiscountBadge mrp={p.mrp} price={p.price} />
                    </td>
                    <td className="px-4 py-2 text-xs">
                      <ul className="flex flex-wrap gap-x-3 gap-y-1">
                        {p.stock.filter((s) => s.qty !== 0).map((s) => (
                          <li key={s.locationId}><span className="text-ink/60">{s.name}</span> <span className="tabular-nums font-medium">{s.qty}</span></li>
                        ))}
                        {p.stock.every((s) => s.qty === 0) && <li className="text-ink/50">No stock</li>}
                      </ul>
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{p.stockAdded}</td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {p.totalStock}
                      <div className="text-xs text-ink/60">{p.websiteReserve === 0 ? 'Full stock online' : `${p.websiteReserve} kept back`}</div>
                    </td>
                    <td className="px-4 py-2">
                      <Badge tone={p.websiteStatus === 'LIVE' ? 'success' : p.websiteStatus === 'DRAFT' ? 'info' : 'neutral'}>
                        {WEBSITE_STATUS_LABEL[p.websiteStatus]}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pagination page={page} total={data.total} pageSize={data.pageSize} noun="products" onPage={(n) => update({ page: String(n) })} />}
      </Card>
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
