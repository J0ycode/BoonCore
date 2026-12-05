import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { badgesKey, Banner, Button, Card, controlClass, ErrorState, LoadingState, useDebounced } from '@boon/ui'
import { Thumb } from '../../components/Thumb.tsx'
import { WebCategorySelect } from '../../components/WebCategorySelect.tsx'
import { productsQueryKey } from '../../lib/products.ts'
import { assignWebCategory, fetchUnplaced, webTreeKey, webUnplacedKey } from '../../lib/webCategories.ts'

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Try again.')

/**
 * Online products with no website category: they open by link and search but sit on no category page.
 * Set one per row or for many at once. The store category is shown only as a hint.
 */
export function UnplacedProductsPanel() {
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim())
  const [page, setPage] = useState(1)
  const [choice, setChoice] = useState<Record<number, number | ''>>({})
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [bulkCategory, setBulkCategory] = useState<number | ''>('')
  const [notice, setNotice] = useState<string | null>(null)

  const list = useQuery({ queryKey: [...webUnplacedKey, q, page], queryFn: () => fetchUnplaced(q, page), placeholderData: keepPreviousData })
  const assign = useMutation({
    mutationFn: ({ ids, categoryId }: { ids: number[]; categoryId: number }) => assignWebCategory(ids, categoryId),
    onSuccess: async ({ updated }, { ids }) => {
      setNotice(`${updated} ${updated === 1 ? 'product' : 'products'} filed.`)
      setSelected((s) => new Set([...s].filter((id) => !ids.includes(id))))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: webUnplacedKey }),
        queryClient.invalidateQueries({ queryKey: webTreeKey }),
        queryClient.invalidateQueries({ queryKey: productsQueryKey }),
        queryClient.invalidateQueries({ queryKey: badgesKey }),
      ])
    },
  })

  const data = list.data
  const products = data?.products ?? []
  const pages = data ? Math.max(1, Math.ceil(data.matching / data.pageSize)) : 1
  const allOnPage = products.length > 0 && products.every((p) => selected.has(p.id))
  const toggle = (id: number) =>
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const togglePage = () =>
    setSelected((s) => {
      const next = new Set(s)
      for (const p of products) {
        if (allOnPage) next.delete(p.id)
        else next.add(p.id)
      }
      return next
    })

  const title = data ? `Products on the website without a website category (${data.count})` : 'Products on the website without a website category'

  return (
    <Card title={title} subtitle="These are live but on no category page. Pick a website category for each; the store category is only a hint.">
      <div className="grid gap-3 px-4 pb-4">
        {data && data.count > 0 && (
          <Banner tone="warning" title={`${data.count} online ${data.count === 1 ? 'product needs' : 'products need'} a website category`} />
        )}
        {assign.isError && <Banner title="Not saved">{errorText(assign.error)}</Banner>}
        {notice && !assign.isError && <Banner tone="success">{notice}</Banner>}
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-48 flex-1 gap-1 text-sm">
            <span className="font-medium">Search</span>
            <input
              type="search"
              className={`${controlClass} w-full py-2`}
              placeholder="Name or SKU"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
            />
          </label>
          <div className="grid min-w-56 flex-1 gap-1 text-sm">
            <span className="font-medium">Set category for selected ({selected.size})</span>
            <WebCategorySelect label="Website category for the selected products" value={bulkCategory} onChange={setBulkCategory} />
          </div>
          <Button
            disabled={selected.size === 0 || bulkCategory === ''}
            loading={assign.isPending}
            loadingLabel="Saving…"
            onClick={() => bulkCategory !== '' && assign.mutate({ ids: [...selected], categoryId: bulkCategory })}
          >
            Set category for selected
          </Button>
        </div>

        {list.isPending ? (
          <LoadingState label="Loading products…" />
        ) : list.isError ? (
          <ErrorState onRetry={() => list.refetch()} />
        ) : products.length === 0 ? (
          <p className="text-sm text-ink/70">{q ? 'No matching products.' : 'Every online product has a website category.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-ink/70">
                  <th scope="col" className="w-8 py-2 pr-2">
                    <input type="checkbox" aria-label="Select all on this page" checked={allOnPage} onChange={togglePage} />
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">Product</th>
                  <th scope="col" className="py-2 pr-3 font-medium">SKU</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Store category (hint)</th>
                  <th scope="col" className="py-2 font-medium">Website category</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {products.map((p) => {
                  const value = choice[p.id] ?? ''
                  return (
                    <tr key={p.id}>
                      <td className="py-2 pr-2">
                        <input type="checkbox" aria-label={`Select ${p.name}`} checked={selected.has(p.id)} onChange={() => toggle(p.id)} />
                      </td>
                      <th scope="row" className="py-2 pr-3 text-left font-normal">
                        <span className="flex items-center gap-2">
                          {p.image ? (
                            <Thumb url={p.image.url} alt="" loading="lazy" className="size-10 shrink-0 rounded-md border border-line object-cover" />
                          ) : (
                            <span aria-hidden="true" className="size-10 shrink-0 rounded-md border border-line bg-canvas" />
                          )}
                          <Link className="underline" to={`/products/${p.id}`}>{p.name}</Link>
                        </span>
                      </th>
                      <td className="py-2 pr-3 text-ink/70">{p.sku ?? '—'}</td>
                      <td className="py-2 pr-3 text-ink/70">{p.category.name}</td>
                      <td className="py-2">
                        <div className="flex min-w-64 gap-2">
                          <WebCategorySelect
                            label={`Website category for ${p.name}`}
                            value={value}
                            onChange={(id) => setChoice((c) => ({ ...c, [p.id]: id }))}
                          />
                          <Button
                            size="sm"
                            disabled={value === '' || assign.isPending}
                            aria-label={`Save website category for ${p.name}`}
                            onClick={() => value !== '' && assign.mutate({ ids: [p.id], categoryId: value })}
                          >
                            Save
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {data && pages > 1 && (
          <nav aria-label="Pages" className="flex items-center justify-between gap-2 text-sm">
            <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>Previous</Button>
            <span>Page {page} of {pages}</span>
            <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage((n) => n + 1)}>Next</Button>
          </nav>
        )}
      </div>
    </Card>
  )
}
