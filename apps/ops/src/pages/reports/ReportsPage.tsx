import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { csvRupees, downloadCsv, fieldClass, nextParams } from '../../components/shared.tsx'
import { Button, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { formatPaise } from '../../lib/format.ts'
import {
  fetchCategories,
  fetchDiscounts,
  fetchLowStock,
  fetchSales,
  fetchStockValue,
  fetchTopProducts,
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

const thClass = 'px-4 py-2 font-medium'
const tdClass = 'px-4 py-2'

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
        <div className="flex flex-wrap items-end gap-3 text-sm">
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
          <div className="flex flex-wrap gap-2" role="group" aria-label="Quick ranges">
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
            <div className="max-h-80 overflow-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Sales by {range.groupBy}</caption>
                <thead className="sticky top-0 border-b border-line bg-white text-ink/60">
                  <tr>
                    <th scope="col" className={thClass}>{range.groupBy === 'month' ? 'Month' : 'Day'}</th>
                    <th scope="col" className={`${thClass} text-right`}>Website</th>
                    <th scope="col" className={`${thClass} text-right`}>Shop (POS)</th>
                    <th scope="col" className={`${thClass} text-right`}>Total</th>
                    <th scope="col" className={`${thClass} text-right`}>Orders</th>
                  </tr>
                </thead>
                <tbody>
                  {d.series.map((p) => (
                    <tr key={p.period} className="border-b border-ink/5 last:border-0">
                      <th scope="row" className={`${tdClass} font-normal`}>{p.period}</th>
                      <td className={`${tdClass} text-right`}>{formatPaise(p.online)}</td>
                      <td className={`${tdClass} text-right`}>{formatPaise(p.pos)}</td>
                      <td className={`${tdClass} text-right font-medium`}>{formatPaise(p.revenue)}</td>
                      <td className={`${tdClass} text-right`}>{p.orders}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </QueryState>
    </Card>
  )
}

function TopProductsSection({ range }: { range: Range }) {
  const top = useQuery({ queryKey: ['ops', 'reports', 'top', range], queryFn: () => fetchTopProducts(range) })
  const exportCsv = () =>
    top.data &&
    downloadCsv(`top-products-${range.from}-${range.to}.csv`, [
      ['Product', 'Units', 'Revenue (INR)'],
      ...top.data.byRevenue.map((p) => [p.name, p.qty, csvRupees(p.revenue)]),
    ])
  return (
    <Card title="Top products" actions={<Button onClick={exportCsv} disabled={!top.data?.byRevenue.length}>Export CSV</Button>}>
      <QueryState query={top} isEmpty={(d) => d.byRevenue.length === 0}>
        {(d) => (
          <div className="grid gap-6 sm:grid-cols-2">
            <section>
              <h3 className="mb-2 text-sm font-semibold">By revenue</h3>
              <HBars rows={d.byRevenue.slice(0, 10).map((p) => ({ key: `${p.productId}-${p.name}`, label: p.name, value: p.revenue }))} />
            </section>
            <section>
              <h3 className="mb-2 text-sm font-semibold">By units sold</h3>
              <HBars
                rows={d.byQty.slice(0, 10).map((p) => ({ key: `${p.productId}-${p.name}`, label: p.name, value: p.qty }))}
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
  const categories = useQuery({ queryKey: ['ops', 'reports', 'categories', range], queryFn: () => fetchCategories(range) })
  const exportCsv = () =>
    categories.data &&
    downloadCsv(`categories-${range.from}-${range.to}.csv`, [
      ['Category', 'Units', 'Revenue (INR)'],
      ...categories.data.map((c) => [c.name, c.qty, csvRupees(c.revenue)]),
    ])
  return (
    <Card title="Revenue by category" actions={<Button onClick={exportCsv} disabled={!categories.data?.length}>Export CSV</Button>}>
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
      ['Location', 'Code', 'Units', 'Value at price (INR)', 'Value at MRP (INR)'],
      ...stock.data.map((l) => [l.name, l.code, l.units, csvRupees(l.value), csvRupees(l.mrpValue)]),
    ])
  return (
    <Card title="Stock value by location" actions={<Button onClick={exportCsv} disabled={!stock.data?.length}>Export CSV</Button>} flush>
      <QueryState query={stock} empty="No active locations" isEmpty={(d) => d.length === 0}>
        {(d) => (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-ink/60">
              <tr>
                <th scope="col" className={thClass}>Location</th>
                <th scope="col" className={`${thClass} text-right`}>Units</th>
                <th scope="col" className={`${thClass} text-right`}>At sale price</th>
                <th scope="col" className={`${thClass} text-right`}>At MRP</th>
              </tr>
            </thead>
            <tbody>
              {d.map((l) => (
                <tr key={l.locationId} className="border-b border-ink/5 last:border-0">
                  <th scope="row" className={`${tdClass} font-medium`}>{l.name}</th>
                  <td className={`${tdClass} text-right`}>{l.units}</td>
                  <td className={`${tdClass} text-right`}>{formatPaise(l.value)}</td>
                  <td className={`${tdClass} text-right`}>{formatPaise(l.mrpValue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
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
          <div className="max-h-96 overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 border-b border-line bg-white text-ink/60">
                <tr>
                  <th scope="col" className={thClass}>Location</th>
                  <th scope="col" className={thClass}>Product</th>
                  <th scope="col" className={thClass}>SKU</th>
                  <th scope="col" className={`${thClass} text-right`}>In stock</th>
                  <th scope="col" className={`${thClass} text-right`}>Alert at</th>
                </tr>
              </thead>
              <tbody>
                {d.map((r) => (
                  <tr key={`${r.location.id}-${r.variantId}`} className="border-b border-ink/5 last:border-0">
                    <td className={tdClass}>{r.location.name}</td>
                    <td className={tdClass}>{r.productName} · {r.variantLabel}</td>
                    <td className={tdClass}>{r.sku}</td>
                    <td className={`${tdClass} text-right font-medium`}>{r.quantity}</td>
                    <td className={`${tdClass} text-right`}>{r.lowStockThreshold}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
    </Card>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-ink/60">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  )
}
