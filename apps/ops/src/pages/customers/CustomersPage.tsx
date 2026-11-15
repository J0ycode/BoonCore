import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { fieldClass, nextParams, Pagination } from '../../components/shared.tsx'
import { Banner, Button, buttonClass, Card, DeleteButton, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { BulkCustomerDeleteDialog, CustomerDeleteDialog } from '../../components/CustomerDeleteDialog.tsx'
import { WALK_IN_PHONE, type BulkResult } from '../../lib/deletes.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'
import { customersCsvUrl, fetchCustomers, fetchCustomerTags, type CustomerFilters } from '../../lib/ops.ts'

const BULK_MAX = 100
const FILTER_KEYS = ['q', 'hasOrders', 'channel', 'lastOrderFrom', 'lastOrderTo', 'tag'] as const

export function CustomersPage() {
  const [params, setParams] = useSearchParams()
  const filters: CustomerFilters = Object.fromEntries(
    FILTER_KEYS.map((k) => [k, params.get(k) ?? undefined]).filter(([, v]) => v),
  )
  const page = Number(params.get('page')) || 1
  const list = useQuery({
    queryKey: ['ops', 'customers', filters, page],
    queryFn: () => fetchCustomers({ ...filters, page }),
    placeholderData: keepPreviousData,
  })
  const tags = useQuery({ queryKey: ['ops', 'customer-tags'], queryFn: fetchCustomerTags, staleTime: 60_000 })
  const [text, setText] = useState(filters.q ?? '')
  const set = (key: string, value: string) => setParams(nextParams(params, { [key]: value || undefined }))
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
  const [deleting, setDeleting] = useState<{ id: number; name: string; phone: string } | null>(null)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'success' | 'warning'; text: string; failures: BulkResult['results'] } | null>(null)
  // Only rows on screen count as selected; the walk-in customer can never be deleted, so it is never selectable.
  const selectable = new Set(list.data?.customers.filter((c) => c.phone !== WALK_IN_PHONE).map((c) => c.id) ?? [])
  const chosen = [...selected].filter((id) => selectable.has(id))
  const allChosen = selectable.size > 0 && chosen.length === selectable.size
  const toggle = (id: number, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['ops', 'customers'] })
  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    set('q', text.trim())
  }

  return (
    <Page
      title="Customers"
      subtitle="Website and shop customers with their order history."
      primaryAction={
        <a href={customersCsvUrl(filters)} className={buttonClass('secondary')} download>
          Export CSV
        </a>
      }
    >
      <Card>
        <form onSubmit={onSearch} role="search" className="flex gap-2">
          <label htmlFor="customer-search" className="sr-only">Search customers</label>
          <input
            id="customer-search"
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Name, phone or email"
            className={`${fieldClass} flex-1`}
          />
          <Button type="submit">Search</Button>
        </form>
        <div className="mt-3 flex flex-wrap gap-3 text-sm">
          <label className="grid gap-1">
            Orders
            <select value={filters.hasOrders ?? ''} onChange={(e) => set('hasOrders', e.target.value)} className={fieldClass}>
              <option value="">Any</option>
              <option value="yes">Has orders</option>
              <option value="no">No orders</option>
            </select>
          </label>
          <label className="grid gap-1">
            Bought on
            <select value={filters.channel ?? ''} onChange={(e) => set('channel', e.target.value)} className={fieldClass}>
              <option value="">Any channel</option>
              <option value="ONLINE">Website</option>
              <option value="POS">Shop (POS)</option>
            </select>
          </label>
          <label className="grid gap-1">
            Last order from
            <input type="date" value={filters.lastOrderFrom ?? ''} onChange={(e) => set('lastOrderFrom', e.target.value)} className={fieldClass} />
          </label>
          <label className="grid gap-1">
            Last order to
            <input type="date" value={filters.lastOrderTo ?? ''} onChange={(e) => set('lastOrderTo', e.target.value)} className={fieldClass} />
          </label>
          <label className="grid gap-1">
            Tag
            <select value={filters.tag ?? ''} onChange={(e) => set('tag', e.target.value)} className={fieldClass}>
              <option value="">Any tag</option>
              {tags.data?.map((t) => <option key={t.tag} value={t.tag}>{t.tag} ({t.count})</option>)}
            </select>
          </label>
        </div>
      </Card>
      <Card flush>
        {notice && (
          <div className="border-b border-line p-4">
            <Banner tone={notice.tone}>
              {notice.text}
              {notice.failures.length > 0 && (
                <ul className="mt-1 list-disc pl-5">
                  {notice.failures.map((f) => (
                    <li key={f.key}>Customer #{f.key}: {'error' in f ? f.error : ''}</li>
                  ))}
                </ul>
              )}
            </Banner>
          </div>
        )}
        {chosen.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-b border-line bg-mist/60 px-4 py-2 text-sm" role="region" aria-label="Selected customers">
            <span>{chosen.length} selected</span>
            <Button size="sm" variant="critical" icon="trash" disabled={chosen.length > BULK_MAX} onClick={() => setBulkOpen(true)}>
              Delete selected
            </Button>
            {chosen.length > BULK_MAX && <span className="text-ink/70">Select at most {BULK_MAX} at a time.</span>}
            <Button size="sm" variant="plain" onClick={() => setSelected(new Set())}>Clear selection</Button>
          </div>
        )}
        {list.isPending ? (
          <LoadingState />
        ) : list.isError ? (
          <ErrorState onRetry={() => list.refetch()} />
        ) : list.data.customers.length === 0 ? (
          <EmptyState heading="No customers match">Try a different search or clear the filters.</EmptyState>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line text-ink/60">
                  <tr>
                    <th scope="col" className="w-10 px-4 py-2">
                      <input
                        type="checkbox"
                        aria-label="Select all customers on this page"
                        checked={allChosen}
                        onChange={(e) => setSelected(e.target.checked ? new Set(selectable) : new Set())}
                      />
                    </th>
                    <th scope="col" className="px-4 py-2 font-medium">Customer</th>
                    <th scope="col" className="px-4 py-2 font-medium">Phone</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Orders</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Lifetime value</th>
                    <th scope="col" className="px-4 py-2 font-medium">Last order</th>
                    <th scope="col" className="px-4 py-2 font-medium">Tags</th>
                    <th scope="col" className="w-12 px-2 py-2"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.customers.map((c) => (
                    <tr key={c.id} className="border-b border-ink/5 last:border-0">
                      <td className="px-4 py-2">
                        {selectable.has(c.id) && (
                          <input type="checkbox" aria-label={`Select ${c.name}`} checked={selected.has(c.id)} onChange={(e) => toggle(c.id, e.target.checked)} />
                        )}
                      </td>
                      <td className="px-4 py-2">
                        <Link to={`/customers/${c.id}`} className="font-medium text-indigo hover:underline">{c.name}</Link>
                        {c.email && <div className="text-xs text-ink/60">{c.email}</div>}
                      </td>
                      <td className="px-4 py-2">{c.phone}</td>
                      <td className="px-4 py-2 text-right">{c.orderCount}</td>
                      <td className="px-4 py-2 text-right">{formatPaise(c.lifetimeValue)}</td>
                      <td className="px-4 py-2">{c.lastOrderAt ? formatDateTime(c.lastOrderAt) : '—'}</td>
                      <td className="px-4 py-2">{c.tags.join(', ')}</td>
                      <td className="px-2 py-1 text-right">
                        {c.phone === WALK_IN_PHONE ? (
                          <span className="sr-only">The walk-in customer cannot be deleted</span>
                        ) : (
                          <DeleteButton name={c.name} onClick={() => setDeleting({ id: c.id, name: c.name, phone: c.phone })} />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={list.data.page}
              total={list.data.total}
              pageSize={list.data.pageSize}
              noun="customers"
              onPage={(p) => setParams(nextParams(params, { page: String(p) }))}
            />
          </>
        )}
      </Card>
      <CustomerDeleteDialog
        customer={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={(r) => {
          setNotice({ tone: 'success', text: r.mode === 'anonymised' ? 'Customer deleted; their orders were kept.' : `Customer deleted${r.orders.length > 0 ? ` with ${r.orders.length} order(s)` : ''}.`, failures: [] })
          void refresh()
        }}
      />
      <BulkCustomerDeleteDialog
        ids={bulkOpen ? chosen : null}
        onClose={() => setBulkOpen(false)}
        onDone={(r) => {
          setNotice({ tone: r.failed > 0 ? 'warning' : 'success', text: `${r.deleted} deleted${r.failed > 0 ? `, ${r.failed} could not be deleted:` : '.'}`, failures: r.results.filter((x) => !x.ok) })
          setSelected(new Set())
          void refresh()
        }}
      />
    </Page>
  )
}
