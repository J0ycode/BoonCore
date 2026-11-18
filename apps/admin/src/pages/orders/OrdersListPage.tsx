import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Banner, Button, Card, DeleteButton, EmptyState, ErrorState, Page, ResponsiveTable, Tabs, Toolbar, useDebounced } from '@boon/ui'
import { BulkOrderDeleteDialog, OrderDeleteDialog } from '../../components/OrderDeleteDialog.tsx'
import type { BulkResult } from '../../lib/deletes.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'
import { fetchOrders, ordersQueryKey, type OrderChannel, type OrderStatus } from '../../lib/orders.ts'
import { fieldClass, nextParams, Pagination } from '../inventory/shared.tsx'
import { OrderStatusBadge } from './shared.tsx'

const PAGE_SIZE = 25
const BULK_MAX = 100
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
  // The search box writes to the URL once typing pauses, so each keystroke does not hit the API.
  const [draft, setDraft] = useState(q)
  const settled = useDebounced(draft.trim())
  useEffect(() => {
    if (settled !== q) setParams((p) => nextParams(p, { q: settled || undefined }), { replace: true })
  }, [settled, q, setParams])
  const data = orders.data
  const filtered = Boolean(q || status || channel || from || to)
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [deleting, setDeleting] = useState<string | null>(null)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'success' | 'warning'; text: string; failures: BulkResult['results'] } | null>(null)
  // Selection only counts rows still on screen, so a deleted or filtered-out order never stays selected.
  const visible = new Set(data?.items.map((o) => o.orderNo) ?? [])
  const chosen = [...selected].filter((n) => visible.has(n))
  const allChosen = visible.size > 0 && chosen.length === visible.size
  const toggle = (orderNo: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (on) next.add(orderNo)
      else next.delete(orderNo)
      return next
    })
  const refresh = () => queryClient.invalidateQueries({ queryKey: ordersQueryKey })

  return (
    <Page
      title="Orders"
      tabs={<Tabs label="Order status" items={tabs.map((t) => ({ id: t.value ?? 'ALL', label: t.label }))} value={status ?? 'ALL'} onChange={(id) => update({ status: id === 'ALL' ? undefined : id })} />}
    >
      <Card flush>
        <div className="border-b border-line p-4">
          <Toolbar
            search={draft}
            onSearch={setDraft}
            searchLabel="Search orders"
            searchPlaceholder="Order number, phone or name"
            activeFilters={[channel, from, to].filter(Boolean).length}
            onClearFilters={() => update({ channel: undefined, from: undefined, to: undefined })}
            filters={
              <>
                <label className="grid gap-1 text-sm sm:flex sm:items-center">
                  <span className="font-medium sm:sr-only">Channel</span>
                  <select className={fieldClass} value={channel ?? ''} onChange={(e) => update({ channel: e.target.value || undefined })}>
                    <option value="">Any channel</option>
                    {channels.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-sm sm:flex sm:items-center sm:gap-2">
                  <span className="font-medium sm:text-xs sm:font-normal sm:text-muted">From</span>
                  <input type="date" className={fieldClass} value={from ?? ''} max={to} onChange={(e) => update({ from: e.target.value || undefined })} />
                </label>
                <label className="grid gap-1 text-sm sm:flex sm:items-center sm:gap-2">
                  <span className="font-medium sm:text-xs sm:font-normal sm:text-muted">To</span>
                  <input type="date" className={fieldClass} value={to ?? ''} min={from} onChange={(e) => update({ to: e.target.value || undefined })} />
                </label>
              </>
            }
          />
        </div>
        {notice && (
          <div className="border-b border-line p-4">
            <Banner tone={notice.tone}>
              {notice.text}
              {notice.failures.length > 0 && (
                <ul className="mt-1 list-disc pl-5">
                  {notice.failures.map((f) => (
                    <li key={f.key}>{f.key}: {'error' in f ? f.error : ''}</li>
                  ))}
                </ul>
              )}
            </Banner>
          </div>
        )}
        {visible.size > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-mist/60 px-4 py-1.5 text-sm" role="region" aria-label="Selected orders">
            <label className="flex min-h-11 items-center gap-2 sm:min-h-9">
              <input type="checkbox" checked={allChosen} onChange={(e) => setSelected(e.target.checked ? new Set(visible) : new Set())} />
              {chosen.length > 0 ? `${chosen.length} selected` : 'Select all orders on this page'}
            </label>
            {chosen.length > 0 && (
              <>
                <Button size="sm" variant="critical" icon="trash" disabled={chosen.length > BULK_MAX} onClick={() => setBulkOpen(true)}>
                  Delete selected
                </Button>
                {chosen.length > BULK_MAX && <span className="text-ink/70">Select at most {BULK_MAX} at a time.</span>}
                <Button size="sm" variant="plain" onClick={() => setSelected(new Set())}>Clear selection</Button>
              </>
            )}
          </div>
        )}
        {orders.isError && !data ? (
          <ErrorState onRetry={() => orders.refetch()} />
        ) : data && data.items.length === 0 ? (
          <EmptyState heading={filtered ? 'No orders match these filters' : 'No orders yet'}>
            {filtered ? 'Try a different search or clear the filters.' : 'Orders from the website appear here once customers check out.'}
          </EmptyState>
        ) : (
          <ResponsiveTable
            label="Orders"
            rows={data?.items}
            rowKey={(o) => o.orderNo}
            loading={orders.isPending}
            stale={orders.isPlaceholderData}
            rowHref={(o) => `/orders/${encodeURIComponent(o.orderNo)}`}
            columns={[
              { id: 'order', header: 'Order', cell: (o) => o.orderNo },
              { id: 'date', header: 'Date', cell: (o) => <span className="whitespace-nowrap text-muted">{formatDateTime(o.createdAt)}</span> },
              {
                id: 'customer',
                header: 'Customer',
                cell: (o) => (
                  <>
                    <div>{o.shipName}</div>
                    <div className="text-xs text-muted">{o.shipPhone} · {o.shipCity}</div>
                  </>
                ),
              },
              { id: 'status', header: 'Status', cell: (o) => <OrderStatusBadge status={o.status} /> },
              { id: 'channel', header: 'Channel', cell: (o) => (o.channel === 'POS' ? 'In store' : 'Online') },
              { id: 'billedBy', header: 'Billed by', cell: (o) => o.cashierName ?? '—' },
              { id: 'assistedBy', header: 'Assisted by', cell: (o) => o.assistedByName ?? '—' },
              { id: 'items', header: 'Items', numeric: true, cell: (o) => o.itemCount },
              { id: 'total', header: 'Total', numeric: true, cell: (o) => formatPaise(o.total) },
            ]}
            card={{
              primary: (o) => `${o.orderNo} · ${o.shipName}`,
              secondary: (o) => `${formatDateTime(o.createdAt)} · ${o.itemCount} ${o.itemCount === 1 ? 'item' : 'items'} · ${o.channel === 'POS' ? 'In store' : 'Online'}`,
              trailing: (o) => (
                <>
                  <span className="font-semibold">{formatPaise(o.total)}</span>
                  <OrderStatusBadge status={o.status} />
                </>
              ),
            }}
            rowActions={(o) => (
              <div className="flex items-center">
                <label className="inline-flex size-11 items-center justify-center sm:size-9">
                  <input type="checkbox" aria-label={`Select order ${o.orderNo}`} checked={selected.has(o.orderNo)} onChange={(e) => toggle(o.orderNo, e.target.checked)} />
                </label>
                <DeleteButton name={`order ${o.orderNo}`} onClick={() => setDeleting(o.orderNo)} />
              </div>
            )}
            rowActionsLabel="Select or delete"
          />
        )}
        {data && (
          <Pagination page={page} total={data.total} pageSize={data.pageSize} noun="orders" onPage={(p) => update({ page: String(p) })} />
        )}
      </Card>
      <OrderDeleteDialog
        orderNo={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={(r) => {
          setNotice({ tone: r.warnings.length > 0 ? 'warning' : 'success', text: [`Order ${r.orderNo} deleted.`, ...r.warnings].join(' '), failures: [] })
          void refresh()
        }}
      />
      <BulkOrderDeleteDialog
        orderNos={bulkOpen ? chosen : null}
        onClose={() => setBulkOpen(false)}
        onDone={(r) => {
          setNotice({
            tone: r.failed > 0 ? 'warning' : 'success',
            text: `${r.deleted} deleted${r.failed > 0 ? `, ${r.failed} could not be deleted:` : '.'} Refund any paid orders in Cashfree.`,
            failures: r.results.filter((x) => !x.ok),
          })
          setSelected(new Set())
          void refresh()
        }}
      />
    </Page>
  )
}
