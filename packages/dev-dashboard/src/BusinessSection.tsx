import { useQuery } from '@tanstack/react-query'
import { Card, ErrorState, LoadingState, TableEmptyRow, TableScroll } from '@boon/ui'
import { useDevRequest } from './api.tsx'
import { devKeys, fetchBusiness, formatRupees, type BusinessPeriod, type BusinessReport } from './dev.ts'
import { Stat, tdClass, theadClass, thClass, trClass } from './shared.tsx'

const periodLabels: Record<BusinessPeriod['period'], string> = { today: 'Today', '7d': 'Last 7 days', '30d': 'Last 30 days' }
const count = (n: number) => n.toLocaleString('en-IN')

const rows: { label: string; value: (p: BusinessPeriod) => string }[] = [
  { label: 'Website orders', value: (p) => count(p.website.orders) },
  { label: 'Website revenue', value: (p) => formatRupees(p.website.revenue) },
  { label: 'POS sales', value: (p) => count(p.pos.orders) },
  { label: 'POS revenue', value: (p) => formatRupees(p.pos.revenue) },
  { label: 'Stock transfers sent', value: (p) => count(p.transfers.sent) },
  { label: 'Stock transfers received', value: (p) => count(p.transfers.received) },
  { label: 'New customers', value: (p) => count(p.newCustomers) },
  { label: 'OTP requests', value: (p) => count(p.otpRequests) },
]

/** Website, POS, stock, customer and CMS numbers across all systems (IST days). Independent of the system switcher. */
export function BusinessSection() {
  const req = useDevRequest()
  const report = useQuery({ queryKey: devKeys.business, queryFn: () => fetchBusiness(req), refetchInterval: 60_000 })

  return (
    <section aria-labelledby="business-heading" className="space-y-3">
      <h2 id="business-heading" className="text-lg font-semibold">Business (all systems)</h2>
      {report.isPending ? (
        <Card><LoadingState label="Loading business numbers…" /></Card>
      ) : report.isError ? (
        <Card><ErrorState onRetry={() => report.refetch()} /></Card>
      ) : (
        <BusinessTables report={report.data} />
      )}
    </section>
  )
}

function BusinessTables({ report }: { report: BusinessReport }) {
  const { periods, lowStock, cms } = report
  const shops = new Map<string, string>()
  for (const p of periods) for (const s of p.pos.byShop) shops.set(String(s.locationId ?? 'unknown'), s.name)

  return (
    <>
      <Card title="Sales and activity" flush>
        <TableScroll label="Sales and activity by period">
          <table className="w-full text-left text-sm">
            <thead className={theadClass}>
              <tr>
                <th scope="col" className={thClass}>Measure</th>
                {periods.map((p) => <th key={p.period} scope="col" className={`${thClass} text-right`}>{periodLabels[p.period]}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className={trClass}>
                  <th scope="row" className={`${tdClass} font-normal`}>{r.label}</th>
                  {periods.map((p) => <td key={p.period} className={`${tdClass} text-right`}>{r.value(p)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </Card>
      <Card title="POS revenue by shop" flush>
        <TableScroll label="POS revenue by shop">
          <table className="w-full text-left text-sm">
            <thead className={theadClass}>
              <tr>
                <th scope="col" className={thClass}>Shop</th>
                {periods.map((p) => <th key={p.period} scope="col" className={`${thClass} text-right`}>{periodLabels[p.period]}</th>)}
              </tr>
            </thead>
            <tbody>
              {shops.size === 0 ? (
                <TableEmptyRow columns={1 + periods.length}>No POS sales in the last 30 days.</TableEmptyRow>
              ) : (
                [...shops].map(([id, name]) => (
                  <tr key={id} className={trClass}>
                    <th scope="row" className={`${tdClass} font-normal`}>{name}</th>
                    {periods.map((p) => {
                      const s = p.pos.byShop.find((x) => String(x.locationId ?? 'unknown') === id)
                      return (
                        <td key={p.period} className={`${tdClass} text-right`}>
                          {s ? `${formatRupees(s.revenue)} (${count(s.orders)})` : '—'}
                        </td>
                      )
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScroll>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Low stock now, by location" flush>
          <TableScroll label="Low-stock variants by location">
            <table className="w-full text-left text-sm">
              <thead className={theadClass}>
                <tr>
                  <th scope="col" className={thClass}>Location</th>
                  <th scope="col" className={`${thClass} text-right`}>Variants at or below threshold</th>
                </tr>
              </thead>
              <tbody>
                {lowStock.length === 0 ? (
                  <TableEmptyRow columns={2}>Nothing is low on stock.</TableEmptyRow>
                ) : (
                  lowStock.map((l) => (
                    <tr key={l.locationId} className={trClass}>
                      <th scope="row" className={`${tdClass} font-normal`}>{l.name} <span className="text-ink/60">({l.code})</span></th>
                      <td className={`${tdClass} text-right text-warning`}>{count(l.count)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableScroll>
        </Card>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Stat label="Banners (active / total)" value={`${cms.banners.active} / ${cms.banners.total}`} />
          <Stat label="Homepage sections (active / total)" value={`${cms.sections.active} / ${cms.sections.total}`} />
          <Stat label="Pages (published / total)" value={`${cms.pages.published} / ${cms.pages.total}`} />
          <Stat label="Blog posts (published / total)" value={`${cms.posts.published} / ${cms.posts.total}`} />
        </dl>
      </div>
    </>
  )
}
