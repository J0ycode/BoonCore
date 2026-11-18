import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { Card, EmptyState, ErrorState, LoadingState, Page, ResponsiveTable, StatCard, StatGrid } from '@boon/ui'
import { fieldClass, nextParams } from '../../components/shared.tsx'
import { formatPaise } from '../../lib/format.ts'
import { fetchLocations, locationsQueryKey, roleLabel } from '../../lib/ops.ts'
import { fetchStaffPerformance, staffPerformanceCsvUrl, type StaffPerformanceFilters, type StaffPerformanceRow } from '../../lib/staffPerformance.ts'
import { BarChart } from './BarChart.tsx'

const DAY_MS = 24 * 3600_000
const istDay = (daysAgo = 0) => new Date(Date.now() + 330 * 60_000 - daysAgo * DAY_MS).toISOString().slice(0, 10)
const role = (s: StaffPerformanceRow) => (s.role ? roleLabel(s.role) : 'Removed account')

/** POS sales per staff member, as cashier and as the helper picked on the till, ranked by value. */
export function StaffPerformancePage() {
  const [params, setParams] = useSearchParams()
  const filters: StaffPerformanceFilters = {
    from: params.get('from') ?? istDay(29),
    to: params.get('to') ?? istDay(),
    locationId: Number(params.get('shop')) || undefined,
  }
  const set = (changes: Record<string, string | undefined>) => setParams(nextParams(params, changes), { replace: true })
  const invalid = filters.from > filters.to
  const shops = useQuery({ queryKey: locationsQueryKey, queryFn: fetchLocations })
  const report = useQuery({
    queryKey: ['ops', 'reports', 'staff-performance', filters],
    queryFn: () => fetchStaffPerformance(filters),
    enabled: !invalid,
  })
  const d = report.data
  const top = d?.staff[0]

  return (
    <Page
      title="Staff performance"
      subtitle="Shop till bills per staff member, as cashier and as helper. Dates are India time; returns are refunds on those bills."
      actions={invalid ? [] : [{ label: 'Export CSV', icon: 'download', href: staffPerformanceCsvUrl(filters), download: true }]}
    >
      <Card>
        <div className="grid grid-cols-2 items-end gap-3 text-sm sm:flex sm:flex-wrap">
          <label className="grid gap-1">
            From
            <input type="date" value={filters.from} max={filters.to} onChange={(e) => set({ from: e.target.value })} className={fieldClass} />
          </label>
          <label className="grid gap-1">
            To
            <input type="date" value={filters.to} min={filters.from} onChange={(e) => set({ to: e.target.value })} className={fieldClass} />
          </label>
          <label className="col-span-2 grid gap-1">
            Shop
            <select value={filters.locationId ?? ''} onChange={(e) => set({ shop: e.target.value || undefined })} className={fieldClass}>
              <option value="">All shops</option>
              {shops.data
                ?.filter((s) => s.type === 'STORE')
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
        {invalid && <p className="mt-3 text-sm text-critical" role="alert">From date must be on or before the to date.</p>}
      </Card>

      {!invalid && report.isPending && <LoadingState />}
      {!invalid && report.isError && <ErrorState onRetry={() => report.refetch()} />}
      {!invalid && d && (
        <>
          <StatGrid>
            <StatCard label="Top seller" value={top ? top.name : '—'} hint={top ? formatPaise(top.value) : undefined} />
            <StatCard label="Total bills" value={d.totals.bills} hint={d.totals.assistedBills ? `${d.totals.assistedBills} with a helper` : undefined} />
            <StatCard label="Total value" value={formatPaise(d.totals.value)} hint={d.totals.returns ? `${formatPaise(d.totals.returns)} returned` : undefined} />
          </StatGrid>

          {d.series.length > 0 && (
            <Card title="Bill value per day">
              <BarChart
                rows={d.series.map((p) => ({ label: p.day, values: { value: p.value } }))}
                series={[{ key: 'value', label: 'Bill value', className: 'fill-tangerine' }]}
              />
            </Card>
          )}

          <Card title="Ranking" flush>
            {d.staff.length === 0 ? (
              <EmptyState heading="No shop bills in this range" />
            ) : (
              <ResponsiveTable
                label="Staff ranking"
                rows={d.staff}
                rowKey={(s) => s.staffId}
                columns={[
                  { id: 'name', header: 'Name', cell: (s) => <span className="font-medium">{s.name}</span> },
                  { id: 'role', header: 'Role', cell: role },
                  { id: 'billed', header: 'Billed', numeric: true, cell: (s) => `${s.billedBills} · ${formatPaise(s.billedValue)}` },
                  { id: 'assisted', header: 'Assisted', numeric: true, cell: (s) => `${s.assistedBills} · ${formatPaise(s.assistedValue)}` },
                  { id: 'avg', header: 'Avg bill', numeric: true, cell: (s) => formatPaise(s.avgBill) },
                  { id: 'returns', header: 'Returns', numeric: true, cell: (s) => formatPaise(s.returns) },
                  { id: 'shop', header: 'Top shop', cell: (s) => s.topShop ?? '—' },
                ]}
                card={{
                  primary: (s) => s.name,
                  secondary: (s) =>
                    `${role(s)} · Billed ${s.billedBills} (${formatPaise(s.billedValue)}) · Assisted ${s.assistedBills} (${formatPaise(s.assistedValue)}) · Avg ${formatPaise(s.avgBill)} · Returns ${formatPaise(s.returns)}`,
                  trailing: (s) => <span className="font-medium">{formatPaise(s.value)}</span>,
                }}
              />
            )}
          </Card>
        </>
      )}
    </Page>
  )
}
