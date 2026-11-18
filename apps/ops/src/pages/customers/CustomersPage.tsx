import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { ChannelBadges, fieldClass, nextParams, Pagination } from '../../components/shared.tsx'
import { Banner, Button, Card, DeleteButton, EmptyState, ErrorState, Page, ResponsiveTable, Toolbar, useDebounced } from '@boon/ui'
import { BulkCustomerDeleteDialog, CustomerDeleteDialog } from '../../components/CustomerDeleteDialog.tsx'
import { WALK_IN_PHONE, type BulkResult } from '../../lib/deletes.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'
import { customersCsvUrl, fetchCustomers, fetchCustomerTags, type CustomerFilters } from '../../lib/ops.ts'

const BULK_MAX = 100
const FILTER_KEYS = ['q', 'audience', 'hasOrders', 'channel', 'lastOrderFrom', 'lastOrderTo', 'tag'] as const

type Customer = Awaited<ReturnType<typeof fetchCustomers>>['customers'][number]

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
  const [deleting, setDeleting] = useState<{ id: number; name: string; phone: string | null } | null>(null)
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
  // The search box writes to the URL once typing pauses, so each keystroke does not hit the API.
  const settled = useDebounced(text.trim())
  const q = filters.q ?? ''
  useEffect(() => {
    if (settled !== q) setParams((p) => nextParams(p, { q: settled || undefined }), { replace: true })
  }, [settled, q, setParams])
  const activeFilters = FILTER_KEYS.filter((k) => k !== 'q' && filters[k]).length
  const customers = list.data?.customers
  const lastOrder = (c: Customer) => (c.lastOrderAt ? formatDateTime(c.lastOrderAt) : '—')

  return (
    <Page
      title="Customers"
      subtitle="Website and shop customers with their order history."
      actions={[{ label: 'Export CSV', icon: 'download', href: customersCsvUrl(filters), download: true }]}
    >
      <Toolbar
        search={text}
        onSearch={setText}
        searchLabel="Search customers"
        searchPlaceholder="Name, phone or email"
        activeFilters={activeFilters}
        onClearFilters={() => setParams(nextParams(params, Object.fromEntries(FILTER_KEYS.filter((k) => k !== 'q').map((k) => [k, undefined]))))}
        filters={
          <>
            <label className="grid gap-1 text-sm">
              Customer of
              <select value={filters.audience ?? ''} onChange={(e) => set('audience', e.target.value)} className={fieldClass}>
                <option value="">Website or shop</option>
                <option value="website">Website</option>
                <option value="shop">Shop</option>
                <option value="both">Both</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Orders
              <select value={filters.hasOrders ?? ''} onChange={(e) => set('hasOrders', e.target.value)} className={fieldClass}>
                <option value="">Any</option>
                <option value="yes">Has orders</option>
                <option value="no">No orders</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Bought on
              <select value={filters.channel ?? ''} onChange={(e) => set('channel', e.target.value)} className={fieldClass}>
                <option value="">Any channel</option>
                <option value="ONLINE">Website</option>
                <option value="POS">Shop (POS)</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Last order from
              <input type="date" value={filters.lastOrderFrom ?? ''} onChange={(e) => set('lastOrderFrom', e.target.value)} className={fieldClass} />
            </label>
            <label className="grid gap-1 text-sm">
              Last order to
              <input type="date" value={filters.lastOrderTo ?? ''} onChange={(e) => set('lastOrderTo', e.target.value)} className={fieldClass} />
            </label>
            <label className="grid gap-1 text-sm">
              Tag
              <select value={filters.tag ?? ''} onChange={(e) => set('tag', e.target.value)} className={fieldClass}>
                <option value="">Any tag</option>
                {tags.data?.map((t) => <option key={t.tag} value={t.tag}>{t.tag} ({t.count})</option>)}
              </select>
            </label>
          </>
        }
      />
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
        {list.isError && !customers ? (
          <ErrorState onRetry={() => list.refetch()} />
        ) : customers?.length === 0 ? (
          <EmptyState heading="No customers match">Try a different search or clear the filters.</EmptyState>
        ) : (
          <>
            {selectable.size > 0 && (
              <label className="flex min-h-11 items-center gap-3 border-b border-line px-4 text-sm">
                <input
                  type="checkbox"
                  aria-label="Select all customers on this page"
                  checked={allChosen}
                  onChange={(e) => setSelected(e.target.checked ? new Set(selectable) : new Set())}
                  className="size-4"
                />
                <span aria-hidden="true">Select all on this page</span>
              </label>
            )}
            <ResponsiveTable
              label="Customers"
              rows={customers}
              rowKey={(c) => c.id}
              loading={list.isPending}
              stale={list.isPlaceholderData}
              rowHref={(c) => `/customers/${c.id}`}
              columns={[
                {
                  id: 'customer',
                  header: 'Customer',
                  cell: (c) => (
                    <>
                      {c.name}
                      {c.email && <span className="block text-xs font-normal text-ink/60">{c.email}</span>}
                    </>
                  ),
                },
                { id: 'channels', header: 'Channel', cell: (c) => <ChannelBadges customer={c} /> },
                { id: 'phone', header: 'Phone', cell: (c) => c.phone },
                { id: 'orders', header: 'Orders', numeric: true, cell: (c) => c.orderCount },
                { id: 'value', header: 'Lifetime value', numeric: true, cell: (c) => formatPaise(c.lifetimeValue) },
                { id: 'last', header: 'Last order', cell: lastOrder },
                { id: 'tags', header: 'Tags', cell: (c) => c.tags.join(', ') },
              ]}
              card={{
                primary: (c) => c.name,
                secondary: (c) => [c.phone, `Last order ${lastOrder(c)}`, c.tags.join(', ')].filter(Boolean).join(' · '),
                trailing: (c) => (
                  <>
                    <ChannelBadges customer={c} />
                    <span className="font-medium">{formatPaise(c.lifetimeValue)}</span>
                    <span className="text-[13px] text-muted">{c.orderCount} orders</span>
                  </>
                ),
              }}
              rowActionsLabel="Select or delete"
              rowActions={(c) => (
                <div className="flex items-center justify-end gap-1">
                  {selectable.has(c.id) && (
                    <label className="inline-flex size-11 items-center justify-center">
                      <input type="checkbox" aria-label={`Select ${c.name}`} checked={selected.has(c.id)} onChange={(e) => toggle(c.id, e.target.checked)} className="size-4" />
                    </label>
                  )}
                  {c.phone === WALK_IN_PHONE ? (
                    <span className="sr-only">The walk-in customer cannot be deleted</span>
                  ) : (
                    <DeleteButton name={c.name} onClick={() => setDeleting({ id: c.id, name: c.name, phone: c.phone })} />
                  )}
                </div>
              )}
            />
            {list.data && (
              <Pagination
                page={list.data.page}
                total={list.data.total}
                pageSize={list.data.pageSize}
                noun="customers"
                onPage={(p) => setParams(nextParams(params, { page: String(p) }))}
              />
            )}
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
