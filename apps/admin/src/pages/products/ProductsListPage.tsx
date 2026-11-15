import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Badge, Banner, Button, ButtonLink, Card, controlClass, DeleteButton, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { ProductDeleteDialog, useCanDelete } from '../../components/ProductDeleteDialog.tsx'
import { Thumb } from '../../components/Thumb.tsx'
import { formatPaise } from '../../lib/format.ts'
import { categoriesQueryKey, fetchCategories, fetchProducts, productsQueryKey } from '../../lib/products.ts'

const PAGE_SIZE = 25
const fieldClass = controlClass

export function ProductsListPage() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const categoryId = Number(params.get('categoryId')) || undefined
  const activeParam = params.get('active')
  const active = activeParam === 'true' ? true : activeParam === 'false' ? false : undefined
  const lowStock = params.get('lowStock') === 'true' || undefined
  const page = Math.max(1, Number(params.get('page')) || 1)

  const filters = { q: q || undefined, categoryId, active, lowStock, page, pageSize: PAGE_SIZE }
  const products = useQuery({
    queryKey: [...productsQueryKey, filters],
    queryFn: () => fetchProducts(filters),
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

  const onSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    update({ q: String(new FormData(e.currentTarget).get('q') ?? '').trim() || undefined })
  }

  const data = products.data
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const filtered = Boolean(q || categoryId || active !== undefined || lowStock)
  const canDelete = useCanDelete()
  const queryClient = useQueryClient()
  const [deleting, setDeleting] = useState<{ id: number; name: string } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  return (
    <Page title="Products" primaryAction={<ButtonLink to="/products/new" variant="primary">Add product</ButtonLink>}>
      {notice && <div className="mb-4"><Banner tone="success">{notice}</Banner></div>}
      <Card flush>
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
          <label className="text-sm">
            <span className="sr-only">Status</span>
            <select className={fieldClass} value={activeParam ?? ''} onChange={(e) => update({ active: e.target.value || undefined })}>
              <option value="">Any status</option>
              <option value="true">Active</option>
              <option value="false">Draft</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={Boolean(lowStock)}
              onChange={(e) => update({ lowStock: e.target.checked ? 'true' : undefined })}
            />
            Low stock
          </label>
        </div>

        {products.isPending ? (
          <LoadingState label="Loading products…" />
        ) : products.isError ? (
          <ErrorState onRetry={() => products.refetch()} />
        ) : data && data.items.length === 0 ? (
          <EmptyState
            heading={filtered ? 'No products match these filters' : 'No products yet'}
            action={filtered ? undefined : <ButtonLink to="/products/new" variant="primary">Add product</ButtonLink>}
          >
            {filtered ? 'Try a different search or clear the filters.' : 'Add your first product to start selling.'}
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
                  <th scope="col" className="px-4 py-2 text-right">Stock</th>
                  {canDelete && <th scope="col" className="w-12 px-2 py-2"><span className="sr-only">Actions</span></th>}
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
                      <div className="text-xs text-ink/60">{p.variantCount} {p.variantCount === 1 ? 'variant' : 'variants'}</div>
                    </td>
                    <td className="px-4 py-2">
                      <Badge tone={p.isActive ? 'success' : 'neutral'}>{p.isActive ? 'Active' : 'Draft'}</Badge>
                    </td>
                    <td className="px-4 py-2 text-ink/80">{p.category.name}</td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatPaise(p.price)}
                      {p.mrp > p.price && <div className="text-xs text-ink/50 line-through">{formatPaise(p.mrp)}</div>}
                    </td>
                    <td className={`px-4 py-2 text-right tabular-nums ${p.totalStock === 0 ? 'text-critical' : ''}`}>{p.totalStock}</td>
                    {canDelete && (
                      <td className="px-2 py-1 text-right">
                        <DeleteButton name={p.name} onClick={() => setDeleting({ id: p.id, name: p.name })} />
                      </td>
                    )}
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
