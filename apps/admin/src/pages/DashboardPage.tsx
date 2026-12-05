import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { badgesQuery, Banner, Card, ErrorState, LoadingState, Page } from '@boon/ui'
import { dashboardQueryKey, fetchDashboardSummary, type DashboardSummary } from '../lib/dashboard.ts'
import { formatPaise } from '../lib/format.ts'
import { fetchVisitors, launchDayShort, visitorsQueryKey } from '../lib/launch.ts'

/** Calendar date in India, for the "today" order filter. */
const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

const tiles = (s: DashboardSummary) => [
  { label: 'Orders to pack', value: String(s.toPack), to: '/orders?status=PAID', alert: s.toPack > 0 },
  { label: 'Orders to ship', value: String(s.toShip), to: '/orders?status=PACKED', alert: s.toShip > 0 },
  {
    label: `Website orders paid today (${s.todayPaidCount} ${s.todayPaidCount === 1 ? 'order' : 'orders'})`,
    value: formatPaise(s.todayPaidRevenue),
    to: `/orders?from=${todayIst()}&to=${todayIst()}`,
    alert: false,
  },
  { label: 'Low-stock items', value: String(s.lowStock), to: '/website-stock?lowStock=true', alert: s.lowStock > 0 },
  { label: 'OTPs waiting to send', value: String(s.pendingOtp), to: '/otp-requests', alert: s.pendingOtp > 0 },
]

/** Anonymous shop visitors: active in the last 5 minutes, and unique since launch (or so far, before launch). */
function VisitorsCard() {
  const visitors = useQuery({ queryKey: visitorsQueryKey, queryFn: fetchVisitors, refetchInterval: 30_000 })
  if (visitors.isPending) return <Card><LoadingState label="Loading visitors…" /></Card>
  if (visitors.isError) return <Card><ErrorState onRetry={() => visitors.refetch()} /></Card>
  const v = visitors.data
  return (
    <section aria-label="Website visitors" className="mb-4 grid grid-cols-2 gap-3 sm:gap-4">
      <div className="rounded-card border border-line bg-surface p-card shadow-card">
        <span className="block text-caption font-medium text-muted">Live on website now</span>
        <span className="mt-1 block text-display tracking-tight tabular-nums text-ink">{v.liveNow}</span>
      </div>
      <div className="rounded-card border border-line bg-surface p-card shadow-card">
        <span className="block text-caption font-medium text-muted">
          {v.launched ? `Visitors since launch (${launchDayShort(v.launchAt)})` : `Visitors so far (before launch on ${launchDayShort(v.launchAt)})`}
        </span>
        <span className="mt-1 block text-display tracking-tight tabular-nums text-ink">{v.visitors}</span>
      </div>
    </section>
  )
}

export function DashboardPage() {
  const summary = useQuery({ queryKey: dashboardQueryKey, queryFn: fetchDashboardSummary, refetchInterval: 60_000 })
  const unplaced = useQuery(badgesQuery('admin')).data?.webCategories ?? 0

  return (
    <Page title="Home">
      {unplaced > 0 && (
        <Banner tone="warning" title={`${unplaced} online ${unplaced === 1 ? 'product has' : 'products have'} no website category`}>
          <p>
            They are on no category page. <Link className="underline" to="/website-categories">Set their website category</Link>.
          </p>
        </Banner>
      )}
      <VisitorsCard />
      {summary.isPending ? (
        <Card><LoadingState label="Loading summary…" /></Card>
      ) : summary.isError ? (
        <Card><ErrorState onRetry={() => summary.refetch()} /></Card>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          {tiles(summary.data).map((t) => (
            <li key={t.to}>
              <Link
                to={t.to}
                className="flex h-full min-h-24 flex-col justify-between rounded-card border border-line bg-surface p-card shadow-card hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo"
              >
                <span className="block text-caption font-medium text-muted">{t.label}</span>
                <span className={`mt-1 block truncate text-display tracking-tight tabular-nums ${t.alert ? 'text-warning' : 'text-ink'}`}>{t.value}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Page>
  )
}
