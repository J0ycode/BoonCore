import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Button, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { formatDateTime, formatPaise } from '../../lib/format.ts'
import { fetchOrders, ordersQueryKey, type OrderChannel, type OrderStatus } from '../../lib/orders.ts'
import { fieldClass, nextParams, Pagination } from '../inventory/shared.tsx'
import { OrderStatusBadge } from './shared.tsx'

const PAGE_SIZE = 25
const tabs: { value?: OrderStatus; label: string }[] = [
  { label: 'All' },
  { value: 'PAID', label: 'To pack' },
  { value: 'PACKED', label: 'To ship' },
  { value: 'SHIPPED', label: 'Shipped' },
  { value: 'DELIVERED', label: 'Delivered' },
  { value: 'CANCELLED', label: 'Cancelled' },
  { value: 'PENDING_PAYMENT', label: 'Awaiting payment' },
]
const channels: { value: OrderChannel; label: string }[] = [
  { value: 'ONLINE', label: 'Online' },
  { value: 'POS', label: 'In store' },
]
const isDate = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined)

export function OrdersListPage() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const status = tabs.find((t) => t.value && t.value === params.get('status'))?.value
  const channel = channels.find((c) => c.value === params.get('channel'))?.value
  const from = isDate(params.get('from'))
  const to = isDate(params.get('to'))
  const page = Math.max(1, Number(params.get('page')) || 1)
  const filters = { q: q || undefined, status, channel, from, to, page, pageSize: PAGE_SIZE }
  const orders = useQuery({
    queryKey: [...ordersQueryKey, 'list', filters],
    queryFn: () => fetchOrders(filters),
    placeholderData: keepPreviousData,
  })
  const update = (changes: Record<string, string | undefined>) => setParams(nextParams(params, changes))
  const onSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    update({ q: String(new FormData(e.currentTarget).get('q') ?? '').trim() || undefined })
  }
  const data = orders.data
  const filtered = Boolean(q || status || channel || from || to)

  return (
    <Page title="Orders">
      <Card flush>
        <nav aria-label="Order status" className="flex gap-1 overflow-x-auto border-b border-line px-2 pt-2">
          {tabs.map((t) => {
            const active = t.value === status
            return (
              <button
                key={t.label}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => update({ status: t.value })}
                className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${
                  active ? 'border-night text-ink' : 'border-transparent text-ink/60 hover:text-ink'
                }`}
              >
                {t.label}
              </button>
            )
          })}
        </nav>
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
          <form role="search" onSubmit={onSearch} className="flex min-w-64 flex-1 gap-2">
            <label htmlFor="order-search" className="sr-only">Search orders</label>
            <input
              id="order-search"
              name="q"
              type="search"
              key={q}
              defaultValue={q}
              placeholder="Order number, phone or name"
              className={`${fieldClass} flex-1`}
            />
            <Button type="submit">Search</Button>
          </form>
          <label className="text-sm">
            <span className="sr-only">Channel</span>
            <select className={fieldClass} value={channel ?? ''} onChange={(e) => update({ channel: e.target.value || undefined })}>
              <option value="">Any channel</option>
              {channels.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col text-xs text-ink/60">
            From
            <input type="date" className={fieldClass} value={from ?? ''} max={to} onChange={(e) => update({ from: e.target.value || undefined })} />
          </label>
          <label className="flex flex-col text-xs text-ink/60">
            To
            <input type="date" className={fieldClass} value={to ?? ''} min={from} onChange={(e) => update({ to: e.target.value || undefined })} />
          </label>
          {filtered && (
            <Button variant="plain" onClick={() => setParams(new URLSearchParams())}>Clear filters</Button>
          )}
        </div>
        {orders.isPending ? (
          <LoadingState label="Loading orders…" />
        ) : orders.isError ? (
          <ErrorState onRetry={() => orders.refetch()} />
        ) : data && data.items.length === 0 ? (
          <EmptyState heading={filtered ? 'No orders match these filters' : 'No orders yet'}>
            {filtered ? 'Try a different search or clear the filters.' : 'Orders from the website appear here once customers check out.'}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Orders</caption>
              <thead className="border-b border-line bg-mist/70 text-xs font-semibold text-ink/70">
                <tr>
                  <th scope="col" className="px-4 py-2">Order</th>
                  <th scope="col" className="px-4 py-2">Date</th>
                  <th scope="col" className="px-4 py-2">Customer</th>
                  <th scope="col" className="px-4 py-2">Status</th>
                  <th scope="col" className="px-4 py-2">Channel</th>
                  <th scope="col" className="px-4 py-2 text-right">Items</th>
                  <th scope="col" className="px-4 py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((o) => (
                  <tr key={o.orderNo} className="border-b border-ink/5 last:border-0 hover:bg-mist/60">
                    <td className="px-4 py-2">
                      <Link to={`/orders/${encodeURIComponent(o.orderNo)}`} className="font-medium text-ink hover:underline">
                        {o.orderNo}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-ink/70">{formatDateTime(o.createdAt)}</td>
                    <td className="px-4 py-2">
                      <div>{o.shipName}</div>
                      <div className="text-xs text-ink/60">{o.shipPhone} · {o.shipCity}</div>
                    </td>
                    <td className="px-4 py-2"><OrderStatusBadge status={o.status} /></td>
                    <td className="px-4 py-2 text-ink/80">{o.channel === 'POS' ? 'In store' : 'Online'}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{o.itemCount}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatPaise(o.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && (
          <Pagination page={page} total={data.total} pageSize={data.pageSize} noun="orders" onPage={(p) => update({ page: String(p) })} />
        )}
      </Card>
    </Page>
  )
}
