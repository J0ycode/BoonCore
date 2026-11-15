import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Card, ErrorState, LoadingState, Page } from '@boon/ui'
import { dashboardQueryKey, fetchDashboardSummary, type DashboardSummary } from '../lib/dashboard.ts'
import { formatPaise } from '../lib/format.ts'

/** Calendar date in India, for the "today" order filter. */
const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

const tiles = (s: DashboardSummary) => [
  { label: 'Orders to pack', value: String(s.toPack), to: '/orders?status=PAID', alert: s.toPack > 0 },
  { label: 'Orders to ship', value: String(s.toShip), to: '/orders?status=PACKED', alert: s.toShip > 0 },
  {
    label: `Paid today (${s.todayPaidCount} ${s.todayPaidCount === 1 ? 'order' : 'orders'})`,
    value: formatPaise(s.todayPaidRevenue),
    to: `/orders?from=${todayIst()}&to=${todayIst()}`,
    alert: false,
  },
  { label: 'Low-stock items', value: String(s.lowStock), to: '/website-stock?lowStock=true', alert: s.lowStock > 0 },
  { label: 'OTPs waiting to send', value: String(s.pendingOtp), to: '/otp-requests', alert: s.pendingOtp > 0 },
]

export function DashboardPage() {
  const summary = useQuery({ queryKey: dashboardQueryKey, queryFn: fetchDashboardSummary, refetchInterval: 60_000 })

  return (
    <Page title="Home">
      {summary.isPending ? (
        <Card><LoadingState label="Loading summary…" /></Card>
      ) : summary.isError ? (
        <Card><ErrorState onRetry={() => summary.refetch()} /></Card>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {tiles(summary.data).map((t) => (
            <li key={t.to}>
              <Link
                to={t.to}
                className="block rounded-xl bg-white p-4 border border-line shadow-card hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo"
              >
                <span className="block text-sm text-ink/70">{t.label}</span>
                <span className={`mt-1 block text-2xl font-semibold tabular-nums ${t.alert ? 'text-warning' : ''}`}>{t.value}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Page>
  )
}
