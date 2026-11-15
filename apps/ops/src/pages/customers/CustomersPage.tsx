import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { fieldClass, nextParams, Pagination } from '../../components/shared.tsx'
import { Button, buttonClass, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { formatDateTime, formatPaise } from '../../lib/format.ts'
import { customersCsvUrl, fetchCustomers, fetchCustomerTags, type CustomerFilters } from '../../lib/ops.ts'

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
                    <th scope="col" className="px-4 py-2 font-medium">Customer</th>
                    <th scope="col" className="px-4 py-2 font-medium">Phone</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Orders</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Lifetime value</th>
                    <th scope="col" className="px-4 py-2 font-medium">Last order</th>
                    <th scope="col" className="px-4 py-2 font-medium">Tags</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.customers.map((c) => (
                    <tr key={c.id} className="border-b border-ink/5 last:border-0">
                      <td className="px-4 py-2">
                        <Link to={`/customers/${c.id}`} className="font-medium text-indigo hover:underline">{c.name}</Link>
                        {c.email && <div className="text-xs text-ink/60">{c.email}</div>}
                      </td>
                      <td className="px-4 py-2">{c.phone}</td>
                      <td className="px-4 py-2 text-right">{c.orderCount}</td>
                      <td className="px-4 py-2 text-right">{formatPaise(c.lifetimeValue)}</td>
                      <td className="px-4 py-2">{c.lastOrderAt ? formatDateTime(c.lastOrderAt) : '—'}</td>
                      <td className="px-4 py-2">{c.tags.join(', ')}</td>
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
    </Page>
  )
}
