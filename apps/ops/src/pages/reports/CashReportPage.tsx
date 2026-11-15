import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { Badge, buttonClass, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { fieldClass, nextParams } from '../../components/shared.tsx'
import { CASH_CATEGORIES, CASH_TYPES, cashCsvUrl, cashTypeLabel, fetchCashReport, type CashFilters, type CashType } from '../../lib/cashReport.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'

const DAY_MS = 24 * 3600_000
const istDay = (daysAgo = 0) => new Date(Date.now() + 330 * 60_000 - daysAgo * DAY_MS).toISOString().slice(0, 10)
const thClass = 'px-4 py-2 font-medium'
const tdClass = 'px-4 py-2'
const num = `${tdClass} text-right tabular-nums`
const money = (paise: number | null) => (paise === null ? '—' : formatPaise(paise))
const signed = (paise: number | null) => (paise === null ? '—' : paise === 0 ? formatPaise(0) : `${paise > 0 ? '+' : '−'}${formatPaise(Math.abs(paise))}`)
const isType = (v: string | null): v is CashType => CASH_TYPES.some((t) => t.value === v)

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
      secondaryActions={
        !invalid && (
          <a href={cashCsvUrl(filters)} className={buttonClass('secondary')} download>
            Export CSV
          </a>
        )
      }
    >
      <Card>
        <div className="flex flex-wrap items-end gap-3 text-sm">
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
          <label className="grid gap-1">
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
          <Card title="Totals">
            <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
              {(
                [
                  ['Expenses', formatPaise(d.totals.expenses)],
                  ['Withdrawals', formatPaise(d.totals.withdrawals)],
                  ['Cash in', formatPaise(d.totals.payIns)],
                  ['Entries', `${d.totals.count}${d.totals.voidedCount ? ` (+${d.totals.voidedCount} voided)` : ''}`],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-ink/60">{label}</dt>
                  <dd className="text-lg font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="By category" flush>
              {d.byCategory.length === 0 ? (
                <EmptyState heading="No entries in this range" />
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-line text-ink/60">
                    <tr>
                      <th scope="col" className={thClass}>Category</th>
                      <th scope="col" className={thClass}>Type</th>
                      <th scope="col" className={`${thClass} text-right`}>Entries</th>
                      <th scope="col" className={`${thClass} text-right`}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.byCategory.map((c) => (
                      <tr key={`${c.type}-${c.category}`} className="border-b border-ink/5 last:border-0">
                        <th scope="row" className={`${tdClass} font-medium`}>{c.label}</th>
                        <td className={tdClass}>{cashTypeLabel(c.type)}</td>
                        <td className={num}>{c.count}</td>
                        <td className={num}>{formatPaise(c.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card title="By shop" flush>
              {d.byShop.length === 0 ? (
                <EmptyState heading="No entries in this range" />
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-line text-ink/60">
                    <tr>
                      <th scope="col" className={thClass}>Shop</th>
                      <th scope="col" className={`${thClass} text-right`}>Expenses</th>
                      <th scope="col" className={`${thClass} text-right`}>Withdrawals</th>
                      <th scope="col" className={`${thClass} text-right`}>Cash in</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.byShop.map((s) => (
                      <tr key={s.locationId} className="border-b border-ink/5 last:border-0">
                        <th scope="row" className={`${tdClass} font-medium`}>{s.name}</th>
                        <td className={num}>{formatPaise(s.expenses)}</td>
                        <td className={num}>{formatPaise(s.withdrawals)}</td>
                        <td className={num}>{formatPaise(s.payIns)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>

          <Card title="Daily drawer" flush>
            {d.daily.length === 0 ? (
              <EmptyState heading="No opened or closed days in this range" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-line text-ink/60">
                    <tr>
                      <th scope="col" className={thClass}>Day</th>
                      <th scope="col" className={thClass}>Shop</th>
                      <th scope="col" className={`${thClass} text-right`}>Float</th>
                      <th scope="col" className={`${thClass} text-right`}>Cash sales</th>
                      <th scope="col" className={`${thClass} text-right`}>Cash refunds</th>
                      <th scope="col" className={`${thClass} text-right`}>Cash in</th>
                      <th scope="col" className={`${thClass} text-right`}>Expenses</th>
                      <th scope="col" className={`${thClass} text-right`}>Withdrawals</th>
                      <th scope="col" className={`${thClass} text-right`}>Expected</th>
                      <th scope="col" className={`${thClass} text-right`}>Counted</th>
                      <th scope="col" className={`${thClass} text-right`}>Variance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.daily.map((r) => (
                      <tr key={`${r.day}-${r.locationId}`} className="border-b border-ink/5 last:border-0">
                        <th scope="row" className={`${tdClass} font-medium whitespace-nowrap`}>
                          {r.day} {!r.closed && <Badge tone="warning">Not closed</Badge>}
                        </th>
                        <td className={tdClass}>{r.shop}</td>
                        <td className={num}>
                          {formatPaise(r.openingFloat)}
                          {r.floatSource && <span className="block text-xs text-ink/60">{r.floatSource === 'CARRIED' ? 'Carried' : 'By hand'}</span>}
                        </td>
                        <td className={num}>{money(r.cashSales)}</td>
                        <td className={num}>{r.cashRefunds === null ? '—' : `−${formatPaise(r.cashRefunds)}`}</td>
                        <td className={num}>{formatPaise(r.payIns)}</td>
                        <td className={num}>{formatPaise(r.expenses)}</td>
                        <td className={num}>{formatPaise(r.withdrawals)}</td>
                        <td className={num}>{money(r.expectedCash)}</td>
                        <td className={num}>{money(r.countedCash)}</td>
                        <td className={`${num} ${r.variance ? 'font-semibold text-critical' : ''}`}>{signed(r.variance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Entries" flush>
            {d.truncated && <p className="px-4 pt-3 text-sm text-warning">Showing the latest {d.entries.length} entries. Narrow the range to see the rest.</p>}
            {d.entries.length === 0 ? (
              <EmptyState heading="No entries in this range" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-line text-ink/60">
                    <tr>
                      <th scope="col" className={thClass}>When</th>
                      <th scope="col" className={thClass}>Shop</th>
                      <th scope="col" className={thClass}>Type</th>
                      <th scope="col" className={thClass}>Category</th>
                      <th scope="col" className={`${thClass} text-right`}>Amount</th>
                      <th scope="col" className={thClass}>Note</th>
                      <th scope="col" className={thClass}>By</th>
                      <th scope="col" className={thClass}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.entries.map((e) => (
                      <tr key={e.id} className={`border-b border-ink/5 last:border-0 ${e.voidedAt ? 'text-ink/50' : ''}`}>
                        <td className={`${tdClass} whitespace-nowrap`}>{formatDateTime(e.createdAt)}</td>
                        <td className={tdClass}>{e.shop}</td>
                        <td className={tdClass}>{cashTypeLabel(e.type)}</td>
                        <td className={tdClass}>{e.categoryLabel}</td>
                        <td className={`${num} ${e.voidedAt ? 'line-through' : ''}`}>{formatPaise(e.amount)}</td>
                        <td className={`${tdClass} max-w-64`}>{e.note ?? '—'}</td>
                        <td className={tdClass}>
                          {e.createdByName}
                          {e.approverName && <span className="block text-xs text-ink/60">Approved by {e.approverName}</span>}
                        </td>
                        <td className={tdClass}>
                          {e.voidedAt ? (
                            <>
                              <Badge tone="critical">Voided</Badge>
                              <span className="block text-xs">
                                {e.voidedByName}, {formatDateTime(e.voidedAt)}: {e.voidReason}
                              </span>
                            </>
                          ) : (
                            <Badge tone="success">Counted</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </Page>
  )
}
