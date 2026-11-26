import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { Badge, Card, EmptyState, ErrorState, LoadingState, Page, ResponsiveTable, StatCard, StatGrid } from '@boon/ui'
import { fieldClass, nextParams } from '../../components/shared.tsx'
import { CASH_CATEGORIES, CASH_TYPES, cashCsvUrl, cashTypeLabel, fetchCashReport, type CashFilters, type CashType } from '../../lib/cashReport.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'

const DAY_MS = 24 * 3600_000
const istDay = (daysAgo = 0) => new Date(Date.now() + 330 * 60_000 - daysAgo * DAY_MS).toISOString().slice(0, 10)
const money = (paise: number | null) => (paise === null ? '—' : formatPaise(paise))
const signed = (paise: number | null) => (paise === null ? '—' : paise === 0 ? formatPaise(0) : `${paise > 0 ? '+' : '−'}${formatPaise(Math.abs(paise))}`)
const isType = (v: string | null): v is CashType => CASH_TYPES.some((t) => t.value === v)

type CashEntry = Awaited<ReturnType<typeof fetchCashReport>>['entries'][number]

function EntryStatus({ entry: e }: { entry: CashEntry }) {
  const edited = e.editedAt && (
    <span className="block text-xs text-ink/60">
      Edited by {e.editedByName}, {formatDateTime(e.editedAt)}
    </span>
  )
  if (!e.voidedAt) {
    return (
      <>
        <Badge tone="success">Counted</Badge>
        {edited}
      </>
    )
  }
  return (
    <>
      <Badge tone="critical">Voided</Badge>
      <span className="block text-xs text-ink/60">
        {e.voidedByName}, {formatDateTime(e.voidedAt)}: {e.voidReason}
      </span>
      {edited}
    </>
  )
}

type DailyRow = Awaited<ReturnType<typeof fetchCashReport>>['daily'][number]

/** Past days close automatically after midnight; today shows whether a tally has been saved yet. */
function DayBadge({ row: r }: { row: DailyRow }) {
  if (r.closed) return <Badge tone="neutral">{r.noTally ? 'Closed · no tally' : 'Closed'}</Badge>
  if (r.tallySaved) return <Badge tone="info">Tally saved</Badge>
  return <Badge tone="warning">Not closed</Badge>
}

/** POS cash drawer report: expenses, withdrawals and cash in per category, shop and day, with every entry and its void status. */
export function CashReportPage() {
  const [params, setParams] = useSearchParams()
  const typeParam = params.get('type')
  const type = isType(typeParam) ? typeParam : undefined
  const categories = type ? CASH_CATEGORIES[type] : [...new Map(Object.values(CASH_CATEGORIES).flat().map((c) => [c.value, c])).values()]
  const categoryParam = params.get('category') ?? undefined
  const filters: CashFilters = {
    from: params.get('from') ?? istDay(29),
    to: params.get('to') ?? istDay(),
    locationId: Number(params.get('shop')) || undefined,
    type,
    category: categories.some((c) => c.value === categoryParam) ? categoryParam : undefined,
  }
  const set = (changes: Record<string, string | undefined>) => setParams(nextParams(params, changes), { replace: true })
  const invalid = filters.from > filters.to
  const report = useQuery({ queryKey: ['ops', 'reports', 'cash', filters], queryFn: () => fetchCashReport(filters), enabled: !invalid })
  const d = report.data

  return (
    <Page
      title="Cash & expenses"
      subtitle="Shop till cash drawer: expenses, withdrawals and cash in. Dates are India time; voided entries are listed but not totalled."
      actions={invalid ? [] : [{ label: 'Export CSV', icon: 'download', href: cashCsvUrl(filters), download: true }]}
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
          <label className="grid gap-1">
            Shop
            <select value={filters.locationId ?? ''} onChange={(e) => set({ shop: e.target.value || undefined })} className={fieldClass}>
              <option value="">All shops</option>
              {d?.shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            Type
            <select value={type ?? ''} onChange={(e) => set({ type: e.target.value || undefined, category: undefined })} className={fieldClass}>
              <option value="">All types</option>
              {CASH_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className="col-span-2 grid gap-1">
            Category
            <select value={filters.category ?? ''} onChange={(e) => set({ category: e.target.value || undefined })} className={fieldClass}>
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {invalid && (
          <p role="alert" className="mt-2 text-sm text-critical">
            The from date must be on or before the to date.
          </p>
        )}
      </Card>

      {!invalid && report.isPending && <LoadingState />}
      {!invalid && report.isError && <ErrorState onRetry={() => report.refetch()} />}
      {!invalid && d && (
        <>
          <StatGrid>
            <StatCard label="Expenses" value={formatPaise(d.totals.expenses)} />
            <StatCard label="Withdrawals" value={formatPaise(d.totals.withdrawals)} />
            <StatCard label="Cash in" value={formatPaise(d.totals.payIns)} />
            <StatCard label="Entries" value={d.totals.count} hint={d.totals.voidedCount ? `+${d.totals.voidedCount} voided` : undefined} />
          </StatGrid>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="By category" flush>
              {d.byCategory.length === 0 ? (
                <EmptyState heading="No entries in this range" />
              ) : (
                <ResponsiveTable
                  label="By category"
                  rows={d.byCategory}
                  rowKey={(c) => `${c.type}-${c.category}`}
                  columns={[
                    { id: 'category', header: 'Category', cell: (c) => <span className="font-medium">{c.label}</span> },
                    { id: 'type', header: 'Type', cell: (c) => cashTypeLabel(c.type) },
                    { id: 'count', header: 'Entries', numeric: true, cell: (c) => c.count },
                    { id: 'amount', header: 'Amount', numeric: true, cell: (c) => formatPaise(c.amount) },
                  ]}
                  card={{
                    primary: (c) => c.label,
                    secondary: (c) => `${cashTypeLabel(c.type)} · ${c.count} entries`,
                    trailing: (c) => <span className="font-medium">{formatPaise(c.amount)}</span>,
                  }}
                />
              )}
            </Card>
            <Card title="By shop" flush>
              {d.byShop.length === 0 ? (
                <EmptyState heading="No entries in this range" />
              ) : (
                <ResponsiveTable
                  label="By shop"
                  rows={d.byShop}
                  rowKey={(s) => s.locationId}
                  columns={[
                    { id: 'shop', header: 'Shop', cell: (s) => <span className="font-medium">{s.name}</span> },
                    { id: 'expenses', header: 'Expenses', numeric: true, cell: (s) => formatPaise(s.expenses) },
                    { id: 'withdrawals', header: 'Withdrawals', numeric: true, cell: (s) => formatPaise(s.withdrawals) },
                    { id: 'in', header: 'Cash in', numeric: true, cell: (s) => formatPaise(s.payIns) },
                  ]}
                  card={{
                    primary: (s) => s.name,
                    secondary: (s) => `Expenses ${formatPaise(s.expenses)} · Withdrawals ${formatPaise(s.withdrawals)} · Cash in ${formatPaise(s.payIns)}`,
                  }}
                />
              )}
            </Card>
          </div>

          <Card title="Daily drawer" flush>
            {d.daily.length === 0 ? (
              <EmptyState heading="No opened or closed days in this range" />
            ) : (
              <ResponsiveTable
                label="Daily drawer"
                rows={d.daily}
                rowKey={(r) => `${r.day}-${r.locationId}`}
                columns={[
                  {
                    id: 'day',
                    header: 'Day',
                    className: 'whitespace-nowrap',
                    cell: (r) => (
                      <span className="font-medium">
                        {r.day} <DayBadge row={r} />
                      </span>
                    ),
                  },
                  { id: 'shop', header: 'Shop', cell: (r) => r.shop },
                  {
                    id: 'float',
                    header: 'Float',
                    numeric: true,
                    cell: (r) => (
                      <>
                        {formatPaise(r.openingFloat)}
                        {r.floatSource && <span className="block text-xs text-ink/60">{r.floatSource === 'CARRIED' ? 'Carried' : 'By hand'}</span>}
                      </>
                    ),
                  },
                  { id: 'sales', header: 'Cash sales', numeric: true, cell: (r) => money(r.cashSales) },
                  { id: 'refunds', header: 'Cash refunds', numeric: true, cell: (r) => (r.cashRefunds === null ? '—' : `−${formatPaise(r.cashRefunds)}`) },
                  { id: 'in', header: 'Cash in', numeric: true, cell: (r) => formatPaise(r.payIns) },
                  { id: 'expenses', header: 'Expenses', numeric: true, cell: (r) => formatPaise(r.expenses) },
                  { id: 'withdrawals', header: 'Withdrawals', numeric: true, cell: (r) => formatPaise(r.withdrawals) },
                  { id: 'expected', header: 'Expected', numeric: true, cell: (r) => money(r.expectedCash) },
                  { id: 'counted', header: 'Counted', numeric: true, cell: (r) => money(r.countedCash) },
                  { id: 'variance', header: 'Variance', numeric: true, cell: (r) => <span className={r.variance ? 'font-semibold text-critical' : ''}>{signed(r.variance)}</span> },
                ]}
                card={{
                  primary: (r) => `${r.day} · ${r.shop}`,
                  secondary: (r) =>
                    `Float ${formatPaise(r.openingFloat)} · Sales ${money(r.cashSales)} · Expected ${money(r.expectedCash)} · Counted ${money(r.countedCash)}`,
                  trailing: (r) => (
                    <>
                      <span className={r.variance ? 'font-semibold text-critical' : ''}>{signed(r.variance)}</span>
                      <DayBadge row={r} />
                    </>
                  ),
                }}
              />
            )}
          </Card>

          <Card title="Entries" flush>
            {d.truncated && <p className="px-4 pt-3 text-sm text-warning">Showing the latest {d.entries.length} entries. Narrow the range to see the rest.</p>}
            {d.entries.length === 0 ? (
              <EmptyState heading="No entries in this range" />
            ) : (
              <ResponsiveTable
                label="Entries"
                rows={d.entries}
                rowKey={(e) => e.id}
                columns={[
                  { id: 'when', header: 'When', className: 'whitespace-nowrap', cell: (e) => formatDateTime(e.createdAt) },
                  { id: 'shop', header: 'Shop', cell: (e) => e.shop },
                  { id: 'type', header: 'Type', cell: (e) => cashTypeLabel(e.type) },
                  { id: 'category', header: 'Category', cell: (e) => e.categoryLabel },
                  { id: 'amount', header: 'Amount', numeric: true, cell: (e) => <span className={e.voidedAt ? 'text-ink/50 line-through' : ''}>{formatPaise(e.amount)}</span> },
                  { id: 'note', header: 'Note', className: 'max-w-64', cell: (e) => e.note ?? '—' },
                  {
                    id: 'by',
                    header: 'By',
                    cell: (e) => (
                      <>
                        {e.createdByName}
                        {e.approverName && <span className="block text-xs text-ink/60">Approved by {e.approverName}</span>}
                      </>
                    ),
                  },
                  { id: 'status', header: 'Status', cell: (e) => <EntryStatus entry={e} /> },
                ]}
                card={{
                  primary: (e) => `${cashTypeLabel(e.type)} · ${e.categoryLabel}`,
                  secondary: (e) =>
                    [formatDateTime(e.createdAt), e.shop, e.createdByName, e.approverName && `approved by ${e.approverName}`, e.note].filter(Boolean).join(' · '),
                  trailing: (e) => (
                    <>
                      <span className={`font-medium ${e.voidedAt ? 'text-ink/50 line-through' : ''}`}>{formatPaise(e.amount)}</span>
                      <EntryStatus entry={e} />
                    </>
                  ),
                }}
              />
            )}
          </Card>
        </>
      )}
    </Page>
  )
}
