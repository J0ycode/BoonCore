import { useMutation, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { csvRupees, downloadCsv, errorMessage, fieldClass, nextParams } from '../../components/shared.tsx'
import { Banner, Button, Card, EmptyState, ErrorState, LoadingState, Page, ResponsiveTable } from '@boon/ui'
import { formatPaise } from '../../lib/format.ts'
import {
  fetchCategories,
  fetchDiscounts,
  fetchLowStock,
  fetchSales,
  fetchStockValue,
  fetchTopProducts,
  REPORT_TOP_N,
  locationsQueryKey,
  fetchLocations,
  type Range,
} from '../../lib/ops.ts'
import { BarChart, HBars } from './BarChart.tsx'

const DAY_MS = 24 * 3600_000
/** YYYY-MM-DD of the IST calendar day `daysAgo` days before today. */
const istDay = (daysAgo = 0) => new Date(Date.now() + 330 * 60_000 - daysAgo * DAY_MS).toISOString().slice(0, 10)

const presets = [
  { label: 'Today', from: () => istDay(), groupBy: 'day' },
  { label: 'Last 7 days', from: () => istDay(6), groupBy: 'day' },
  { label: 'Last 30 days', from: () => istDay(29), groupBy: 'day' },
  { label: 'Last 12 months', from: () => istDay(364), groupBy: 'month' },
] as const

export function ReportsPage() {
  const [params, setParams] = useSearchParams()
  const range: Range = {
    from: params.get('from') ?? istDay(29),
    to: params.get('to') ?? istDay(),
    groupBy: params.get('groupBy') === 'month' ? 'month' : 'day',
  }
  const set = (changes: Record<string, string | undefined>) => setParams(nextParams(params, changes), { replace: true })
  const invalid = range.from > range.to

  return (
    <Page title="Reports" subtitle="Dates are India time. Sales count paid, packed, shipped and delivered orders.">
      <Card>
        <div className="grid grid-cols-2 items-end gap-3 text-sm sm:flex sm:flex-wrap">
          <label className="grid gap-1">
            From
            <input type="date" value={range.from} max={range.to} onChange={(e) => set({ from: e.target.value })} className={fieldClass} />
          </label>
          <label className="grid gap-1">
            To
            <input type="date" value={range.to} min={range.from} onChange={(e) => set({ to: e.target.value })} className={fieldClass} />
          </label>
          <label className="grid gap-1">
            Group by
            <select value={range.groupBy} onChange={(e) => set({ groupBy: e.target.value })} className={fieldClass}>
              <option value="day">Day</option>
              <option value="month">Month</option>
            </select>
          </label>
          <div className="col-span-2 flex flex-wrap gap-2" role="group" aria-label="Quick ranges">
            {presets.map((p) => (
              <Button key={p.label} onClick={() => set({ from: p.from(), to: istDay(), groupBy: p.groupBy })}>{p.label}</Button>
            ))}
          </div>
        </div>
        {invalid && <p role="alert" className="mt-2 text-sm text-critical">The from date must be on or before the to date.</p>}
      </Card>
      {!invalid && (
        <>
          <SalesSection range={range} />
          <div className="grid gap-4 lg:grid-cols-2">
            <TopProductsSection range={range} />
            <CategoriesSection range={range} />
          </div>
          <DiscountsSection range={range} />
        </>
      )}
      <StockValueSection />
      <LowStockSection locationId={Number(params.get('stockLocation')) || undefined} onLocation={(id) => set({ stockLocation: id })} />
    </Page>
  )
}

/** Renders loading, error and empty states for a report query and the content otherwise. */
function QueryState<T>({ query, isEmpty, empty = 'Nothing in this range', children }: {
  empty?: string
  query: { isPending: boolean; isError: boolean; data?: T; refetch: () => unknown }
  isEmpty: (data: T) => boolean
  children: (data: T) => ReactNode
}) {
  if (query.isPending) return <LoadingState />
  if (query.isError || query.data === undefined) return <ErrorState onRetry={() => query.refetch()} />
  if (isEmpty(query.data)) return <EmptyState heading={empty} />
  return <>{children(query.data)}</>
}

function SalesSection({ range }: { range: Range }) {
  const sales = useQuery({ queryKey: ['ops', 'reports', 'sales', range], queryFn: () => fetchSales(range) })
  const exportCsv = () =>
    sales.data &&
    downloadCsv(`sales-${range.from}-${range.to}.csv`, [
      ['Period', 'Website (INR)', 'Shop POS (INR)', 'Total (INR)', 'Orders', 'Discount (INR)'],
      ...sales.data.series.map((p) => [p.period, csvRupees(p.online), csvRupees(p.pos), csvRupees(p.revenue), p.orders, csvRupees(p.discount)]),
    ])
  return (
    <Card title="Sales" actions={<Button onClick={exportCsv} disabled={!sales.data?.series.length}>Export CSV</Button>}>
      <QueryState query={sales} isEmpty={(d) => d.series.length === 0}>
        {(d) => (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
              <Stat label="Revenue" value={formatPaise(d.totals.revenue)} />
              <Stat label="Orders" value={String(d.totals.orders)} />
              <Stat label="Website" value={`${formatPaise(d.byChannel.ONLINE.revenue)} · ${d.byChannel.ONLINE.orders}`} />
              <Stat label="Shop (POS)" value={`${formatPaise(d.byChannel.POS.revenue)} · ${d.byChannel.POS.orders}`} />
            </dl>
            <BarChart
              rows={d.series.map((p) => ({ label: p.period, values: { online: p.online, pos: p.pos } }))}
              series={[
                { key: 'online', label: 'Website', className: 'fill-indigo' },
                { key: 'pos', label: 'Shop (POS)', className: 'fill-tangerine' },
              ]}
            />
            {d.byLocation.length > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold">Shop sales by location</h3>
                <HBars
                  rows={d.byLocation.map((l) => ({ key: String(l.locationId ?? 'unknown'), label: `${l.name} · ${l.orders} orders`, value: l.revenue }))}
                />
              </section>
            )}
            <ResponsiveTable
              label={`Sales by ${range.groupBy}`}
              rows={d.series}
              rowKey={(p) => p.period}
              maxHeight="20rem"
              columns={[
                { id: 'period', header: range.groupBy === 'month' ? 'Month' : 'Day', cell: (p) => p.period },
                { id: 'online', header: 'Website', numeric: true, cell: (p) => formatPaise(p.online) },
                { id: 'pos', header: 'Shop (POS)', numeric: true, cell: (p) => formatPaise(p.pos) },
                { id: 'total', header: 'Total', numeric: true, cell: (p) => <span className="font-medium">{formatPaise(p.revenue)}</span> },
                { id: 'orders', header: 'Orders', numeric: true, cell: (p) => p.orders },
              ]}
              card={{
                primary: (p) => p.period,
                secondary: (p) => `Website ${formatPaise(p.online)} · Shop ${formatPaise(p.pos)}`,
                trailing: (p) => (
                  <>
                    <span className="font-medium">{formatPaise(p.revenue)}</span>
                    <span className="text-[13px] text-muted">{p.orders} orders</span>
                  </>
                ),
              }}
            />
          </div>
        )}
      </QueryState>
    </Card>
  )
}

function TopProductsSection({ range }: { range: Range }) {
  const top = useQuery({ queryKey: ['ops', 'reports', 'top', range], queryFn: () => fetchTopProducts(range, REPORT_TOP_N) })
  const exportCsv = useMutation({
    mutationFn: async () =>
      downloadCsv(`top-products-${range.from}-${range.to}.csv`, [
        ['Product', 'Units', 'Revenue (INR)'],
        ...(await fetchTopProducts(range)).byRevenue.map((p) => [p.name, p.qty, csvRupees(p.revenue)]),
      ]),
  })
  return (
    <Card title={`Top ${REPORT_TOP_N} products`} actions={<Button onClick={() => exportCsv.mutate()} disabled={!top.data?.byRevenue.length || exportCsv.isPending}>Export CSV</Button>}>
      {exportCsv.isError && <Banner tone="critical">{errorMessage(exportCsv.error)}</Banner>}
      <QueryState query={top} isEmpty={(d) => d.byRevenue.length === 0}>
        {(d) => (
          <div className="grid gap-6 sm:grid-cols-2">
            <section>
              <h3 className="mb-2 text-sm font-semibold">By revenue</h3>
              <HBars rows={d.byRevenue.map((p) => ({ key: `${p.productId}-${p.name}`, label: p.name, value: p.revenue }))} />
            </section>
            <section>
              <h3 className="mb-2 text-sm font-semibold">By units sold</h3>
              <HBars
                rows={d.byQty.map((p) => ({ key: `${p.productId}-${p.name}`, label: p.name, value: p.qty }))}
                format={(n) => `${n} units`}
              />
            </section>
          </div>
        )}
      </QueryState>
    </Card>
  )
}

function CategoriesSection({ range }: { range: Range }) {
  const categories = useQuery({ queryKey: ['ops', 'reports', 'categories', range], queryFn: () => fetchCategories(range, REPORT_TOP_N) })
  const exportCsv = useMutation({
    mutationFn: async () =>
      downloadCsv(`categories-${range.from}-${range.to}.csv`, [
        ['Category', 'Units', 'Revenue (INR)'],
        ...(await fetchCategories(range)).map((c) => [c.name, c.qty, csvRupees(c.revenue)]),
      ]),
  })
  return (
    <Card title={`Top ${REPORT_TOP_N} categories`} actions={<Button onClick={() => exportCsv.mutate()} disabled={!categories.data?.length || exportCsv.isPending}>Export CSV</Button>}>
      {exportCsv.isError && <Banner tone="critical">{errorMessage(exportCsv.error)}</Banner>}
      <QueryState query={categories} isEmpty={(d) => d.length === 0}>
        {(d) => (
          <>
            <HBars rows={d.map((c) => ({ key: String(c.categoryId ?? 'deleted'), label: c.name, value: c.revenue }))} />
            <p className="mt-3 text-xs text-ink/60">Line totals before order discounts.</p>
          </>
        )}
      </QueryState>
    </Card>
  )
}

function DiscountsSection({ range }: { range: Range }) {
  const discounts = useQuery({ queryKey: ['ops', 'reports', 'discounts', range], queryFn: () => fetchDiscounts(range) })
  const exportCsv = () =>
    discounts.data &&
    downloadCsv(`discounts-${range.from}-${range.to}.csv`, [
      ['Coupon', 'Orders', 'Discount (INR)'],
      ...discounts.data.byCode.map((c) => [c.code ?? 'No coupon', c.orders, csvRupees(c.discount)]),
    ])
  return (
    <Card title="Discounts given" actions={<Button onClick={exportCsv} disabled={!discounts.data?.byCode.length}>Export CSV</Button>}>
      <QueryState query={discounts} isEmpty={(d) => d.byCode.length === 0}>
        {(d) => (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-4 text-sm">
              <Stat label="Total discount" value={formatPaise(d.totalDiscount)} />
              <Stat label="Discounted orders" value={String(d.discountedOrders)} />
            </dl>
            <HBars rows={d.byCode.map((c) => ({ key: c.code ?? '-', label: c.code ?? 'No coupon', value: c.discount }))} />
          </div>
        )}
      </QueryState>
    </Card>
  )
}

function StockValueSection() {
  const stock = useQuery({ queryKey: ['ops', 'reports', 'stock-value'], queryFn: fetchStockValue })
  const exportCsv = () =>
    stock.data &&
    downloadCsv(`stock-value-${istDay()}.csv`, [
      ['Location', 'Code', 'Units', 'Value at price (INR)', 'Value at MRP (INR)', 'Value at cost (INR)', 'Units with a cost'],
      ...stock.data.map((l) => [l.name, l.code, l.units, csvRupees(l.value), csvRupees(l.mrpValue), csvRupees(l.costValue), l.costedUnits]),
    ])
  return (
    <Card title="Stock value by location" actions={<Button onClick={exportCsv} disabled={!stock.data?.length}>Export CSV</Button>} flush>
      <QueryState query={stock} empty="No active locations" isEmpty={(d) => d.length === 0}>
        {(d) => (
          <ResponsiveTable
            label="Stock value by location"
            rows={d}
            rowKey={(l) => l.locationId}
            columns={[
              { id: 'location', header: 'Location', cell: (l) => <span className="font-medium">{l.name}</span> },
              { id: 'units', header: 'Units', numeric: true, cell: (l) => l.units },
              { id: 'value', header: 'At sale price', numeric: true, cell: (l) => formatPaise(l.value) },
              { id: 'mrp', header: 'At MRP', numeric: true, cell: (l) => formatPaise(l.mrpValue) },
              {
                id: 'cost',
                header: 'At cost',
                numeric: true,
                cell: (l) => (
                  <>
                    {formatPaise(l.costValue)}
                    {l.costedUnits < l.units && <span className="block text-xs text-ink/60">{l.costedUnits} of {l.units} units have a cost</span>}
                  </>
                ),
              },
            ]}
            card={{
              primary: (l) => l.name,
              secondary: (l) => `${l.units} units · ${formatPaise(l.mrpValue)} at MRP · ${formatPaise(l.costValue)} at cost${l.costedUnits < l.units ? ` (${l.costedUnits} units costed)` : ''}`,
              trailing: (l) => <span className="font-medium">{formatPaise(l.value)}</span>,
            }}
          />
        )}
      </QueryState>
    </Card>
  )
}

function LowStockSection({ locationId, onLocation }: { locationId?: number; onLocation: (id: string | undefined) => void }) {
  const locations = useQuery({ queryKey: locationsQueryKey, queryFn: fetchLocations, staleTime: 60_000 })
  const low = useQuery({ queryKey: ['ops', 'reports', 'low-stock', locationId], queryFn: () => fetchLowStock(locationId) })
  const exportCsv = () =>
    low.data &&
    downloadCsv(`low-stock-${istDay()}.csv`, [
      ['Location', 'SKU', 'Product', 'Variant', 'Quantity', 'Threshold'],
      ...low.data.map((r) => [r.location.name, r.sku, r.productName, r.variantLabel, r.quantity, r.lowStockThreshold]),
    ])
  return (
    <Card
      title="Low stock"
      flush
      actions={
        <div className="flex items-center gap-2">
          <label htmlFor="low-stock-location" className="sr-only">Location</label>
          <select
            id="low-stock-location"
            value={locationId ?? ''}
            onChange={(e) => onLocation(e.target.value || undefined)}
            className={fieldClass}
          >
            <option value="">All locations</option>
            {locations.data?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          <Button onClick={exportCsv} disabled={!low.data?.length}>Export CSV</Button>
        </div>
      }
    >
      <QueryState query={low} empty="Nothing is running low" isEmpty={(d) => d.length === 0}>
        {(d) => (
          <ResponsiveTable
            label="Low stock"
            rows={d}
            rowKey={(r) => `${r.location.id}-${r.variantId}`}
            maxHeight="24rem"
            columns={[
              { id: 'location', header: 'Location', cell: (r) => r.location.name },
              { id: 'product', header: 'Product', cell: (r) => `${r.productName} · ${r.variantLabel}` },
              { id: 'sku', header: 'SKU', cell: (r) => r.sku },
              { id: 'qty', header: 'In stock', numeric: true, cell: (r) => <span className="font-medium">{r.quantity}</span> },
              { id: 'alert', header: 'Alert at', numeric: true, cell: (r) => r.lowStockThreshold },
            ]}
            card={{
              primary: (r) => `${r.productName} · ${r.variantLabel}`,
              secondary: (r) => `${r.location.name} · ${r.sku} · alert at ${r.lowStockThreshold}`,
              trailing: (r) => <span className="font-medium">{r.quantity} left</span>,
            }}
          />
        )}
      </QueryState>
    </Card>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-ink/60">{label}</dt>
      <dd className="font-semibold [overflow-wrap:anywhere]">{value}</dd>
    </div>
  )
}
