import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Badge, Card, Checkbox, EmptyState, Page, ResponsiveTable, StatCard, StatGrid, Toolbar, receiptMethodLabel, useDebounced } from '@boon/ui'
import { fieldClass, nextParams, Pagination } from '../../components/shared.tsx'
import { billFiltersFrom, fetchBills, returnsBadge, type BillRow } from '../../lib/bills.ts'
import { formatPaise } from '../../lib/format.ts'

const FILTER_KEYS = ['shop', 'cashier', 'method', 'returns'] as const

const istDateTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const when = (b: BillRow) => istDateTime.format(new Date(b.createdAt))
const customer = (b: BillRow) => (b.customer ? `${b.customer.name} · ${b.customer.phone.slice(-10)}` : 'Walk-in')
const methods = (b: BillRow) => b.methods.map(receiptMethodLabel).join(' + ') || '—'
const billHref = (b: BillRow) => `/bills/${encodeURIComponent(b.orderNo)}`

function ReturnsBadge({ bill }: { bill: BillRow }) {
  const text = returnsBadge(bill)
  return text ? <Badge tone="warning">{text}</Badge> : null
}

/** Every POS bill across the shops, newest first; a bill opens its full receipt. Days are India time. */
export function BillsPage() {
  const [params, setParams] = useSearchParams()
  const filters = billFiltersFrom(params)
  const invalid = filters.from > filters.to
  const list = useQuery({
    queryKey: ['ops', 'bills', filters],
    queryFn: () => fetchBills(filters),
    placeholderData: keepPreviousData,
    enabled: !invalid,
  })
  const set = (changes: Record<string, string | undefined>) => setParams(nextParams(params, changes), { replace: true })
  const [text, setText] = useState(filters.q ?? '')
  // The search box writes to the URL once typing pauses, so each keystroke does not hit the API.
  const settled = useDebounced(text.trim())
  const q = filters.q ?? ''
  useEffect(() => {
    if (settled !== q) setParams((p) => nextParams(p, { q: settled || undefined }), { replace: true })
  }, [settled, q, setParams])
  const d = list.data
  const activeFilters = FILTER_KEYS.filter((k) => params.get(k)).length

  return (
    <Page title="Bills" subtitle="Every shop till bill. Dates are India time; open a bill for its full receipt.">
      <Card>
        <div className="grid grid-cols-2 items-end gap-3 text-sm sm:flex sm:flex-wrap">
          <label className="grid gap-1">
            From
            <input type="date" value={filters.from} max={filters.to} onChange={(e) => set({ from: e.target.value || undefined })} className={fieldClass} />
          </label>
          <label className="grid gap-1">
            To
            <input type="date" value={filters.to} min={filters.from} onChange={(e) => set({ to: e.target.value || undefined })} className={fieldClass} />
          </label>
          <label className="col-span-2 grid gap-1">
            Shop
            <select value={filters.locationId ?? ''} onChange={(e) => set({ shop: e.target.value || undefined })} className={fieldClass}>
              <option value="">All shops</option>
              {d?.shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.billPrefix ? ` (${s.billPrefix})` : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
        {invalid && <p className="mt-3 text-sm text-critical" role="alert">From date must be on or before the to date.</p>}
      </Card>

      <Toolbar
        search={text}
        onSearch={setText}
        searchLabel="Search bills"
        searchPlaceholder="Bill no (POSB1-00012 or 12), phone or name"
        activeFilters={activeFilters}
        onClearFilters={() => set({ shop: undefined, cashier: undefined, method: undefined, returns: undefined })}
        filters={
          <>
            <label className="grid gap-1 text-sm">
              Cashier
              <select value={filters.cashierId ?? ''} onChange={(e) => set({ cashier: e.target.value || undefined })} className={fieldClass}>
                <option value="">Anyone</option>
                {d?.cashiers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Payment
              <select value={filters.method ?? ''} onChange={(e) => set({ method: e.target.value || undefined })} className={fieldClass}>
                <option value="">Any method</option>
                <option value="CASH">Cash</option>
                <option value="UPI">UPI</option>
                <option value="CARD">Card</option>
              </select>
            </label>
            <Checkbox
              label="With returns or exchanges"
              className="self-end py-2"
              checked={filters.returns === 'yes'}
              onChange={(e) => set({ returns: e.target.checked ? 'yes' : undefined })}
            />
          </>
        }
      />

      {!invalid && d && (
        <StatGrid>
          <StatCard label="Bills" value={d.totals.bills} />
          <StatCard label="Net sales" value={formatPaise(d.totals.netSales)} hint={d.totals.returns ? `${formatPaise(d.totals.sales)} billed · ${formatPaise(d.totals.returns)} returned` : undefined} />
          <StatCard label="Discounts given" value={formatPaise(d.totals.discounts)} hint={d.totals.credits ? `${formatPaise(d.totals.credits)} in Boon Credits` : undefined} />
        </StatGrid>
      )}

      {!invalid && (
        <Card title="Bills" flush>
          <ResponsiveTable
            label="Bills"
            rows={d?.items}
            rowKey={(b) => b.orderNo}
            rowHref={billHref}
            loading={list.isPending}
            error={list.isError && !d}
            onRetry={() => list.refetch()}
            stale={list.isPlaceholderData}
            empty={<EmptyState heading="No bills match">Try another date range, search or filter.</EmptyState>}
            columns={[
              { id: 'no', header: 'Bill no', cell: (b) => <span className="font-medium">{b.orderNo}</span> },
              { id: 'when', header: 'Date (IST)', cell: when },
              { id: 'shop', header: 'Shop', cell: (b) => b.shop?.name ?? '—' },
              { id: 'customer', header: 'Customer', cell: customer },
              { id: 'items', header: 'Items', numeric: true, cell: (b) => b.itemCount },
              { id: 'total', header: 'Total', numeric: true, cell: (b) => formatPaise(b.total) },
              { id: 'paid', header: 'Paid by', cell: methods },
              { id: 'cashier', header: 'Cashier', cell: (b) => b.cashierName ?? '—' },
              { id: 'assisted', header: 'Assisted by', cell: (b) => b.assistedByName ?? '—' },
              { id: 'returns', header: 'Returns', cell: (b) => <ReturnsBadge bill={b} /> },
            ]}
            card={{
              primary: (b) => (
                <span className="flex flex-wrap items-center gap-2">
                  {b.orderNo}
                  <ReturnsBadge bill={b} />
                </span>
              ),
              secondary: (b) =>
                `${when(b)} · ${b.shop?.name ?? '—'} · ${customer(b)} · ${b.itemCount} item${b.itemCount === 1 ? '' : 's'} · ${methods(b)} · Billed by ${b.cashierName ?? '—'}${b.assistedByName ? ` · Assisted by ${b.assistedByName}` : ''}`,
              trailing: (b) => <span className="font-medium">{formatPaise(b.total)}</span>,
            }}
          />
          {d && d.totals.bills > 0 && (
            <Pagination page={d.page} total={d.totals.bills} pageSize={d.pageSize} noun="bills" onPage={(p) => setParams(nextParams(params, { page: String(p) }))} />
          )}
        </Card>
      )}
    </Page>
  )
}
