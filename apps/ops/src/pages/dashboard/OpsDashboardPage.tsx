import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { isDeveloper } from '../../lib/access.ts'
import { fetchMe, meQueryKey } from '../../lib/api.ts'
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingState,
  Page,
  Pagination,
  Select,
  TableScroll,
  buttonClass,
} from '@boon/ui'
import {
  APP_LABELS,
  APPS,
  CATEGORIES,
  CATEGORY_LABELS,
  KPI_LABELS,
  KPIS,
  PAGE_SIZE,
  RANGES,
  SEVERITIES,
  activityCsvUrl,
  fetchActivity,
  fetchActors,
  fetchKpis,
  fetchNewCount,
  filtersFromParams,
  filtersToParams,
  initials,
  relativeTime,
  targetLink,
  updateFilters,
  type ActivityFilters,
  type ActivityRow,
  type AppTag,
  type Category,
  type Kpi,
  type Origins,
  type Range,
  type Severity,
} from '../../lib/activity.ts'

const REFRESH_MS = 10_000
const exact = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Kolkata' })
const RANGE_LABELS: Record<Range, string> = { today: 'Today', '7d': 'Last 7 days', '30d': 'Last 30 days', custom: 'Custom' }
const ROLE_LABELS: Record<string, string> = { DEVELOPER: 'Developer', OWNER: 'Owner', STORE_STAFF: 'Store staff', STAFF: 'Staff' }

function ActorCell({ row }: { row: ActivityRow }) {
  const name =
    row.actorType === 'SYSTEM'
      ? 'System'
      : row.actorType === 'ANONYMOUS'
        ? 'Not signed in'
        : (row.actorName ?? (row.actorType === 'CUSTOMER' ? `Customer #${row.customerId}` : `Staff #${row.actorId}`))
  const sub = row.actorType === 'STAFF' ? (ROLE_LABELS[row.actorRole ?? ''] ?? 'Staff') : row.actorType === 'CUSTOMER' ? 'Customer' : ''
  return (
    <div className="flex items-center gap-2">
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-line/70 text-xs font-semibold text-ink/80">
        {row.actorType === 'SYSTEM' ? 'SYS' : initials(row.actorName)}
      </span>
      <span className="min-w-0">
        {row.actorType === 'CUSTOMER' && row.customerId ? (
          <Link to={`/customers/${row.customerId}`} className="block truncate font-medium underline-offset-2 hover:underline">
            {name}
          </Link>
        ) : (
          <span className="block truncate font-medium">{name}</span>
        )}
        {sub && <span className="block text-xs text-ink/60">{sub}</span>}
      </span>
    </div>
  )
}

function TargetCell({ row, origins }: { row: ActivityRow; origins: Origins | undefined }) {
  if (!row.targetId) return <span className="text-ink/40">None</span>
  const label = `${row.targetType ?? ''} ${row.targetId}`.trim()
  const link = targetLink(row, origins)
  if (!link) return <span className="text-ink/70">{label}</span>
  const cls = 'underline-offset-2 hover:underline focus-visible:underline'
  return link.internal ? (
    <Link to={link.href} className={cls}>
      {label}
    </Link>
  ) : (
    <a href={link.href} className={cls} target="_blank" rel="noreferrer">
      {label}
      <span className="sr-only"> (opens the admin app in a new tab)</span>
    </a>
  )
}

export function OpsDashboardPage() {
  const [params, setParams] = useSearchParams()
  const filters = filtersFromParams(params)
  const [paused, setPaused] = useState(false)
  const [search, setSearch] = useState(filters.q ?? '')
  const live = !paused && filters.page === 1
  // The audit log is DEVELOPER-only; owners would land on the no-access page, so the link is hidden for them.
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const developer = me.data ? isDeveloper(me.data) : false

  const set = (change: Partial<ActivityFilters>) => setParams(filtersToParams(updateFilters(filters, change)))

  const actors = useQuery({ queryKey: ['ops', 'activity', 'actors'], queryFn: fetchActors, staleTime: 5 * 60_000 })
  const feed = useQuery({
    queryKey: ['ops', 'activity', 'feed', filters],
    queryFn: () => fetchActivity(filters),
    placeholderData: keepPreviousData,
    refetchInterval: live ? REFRESH_MS : false,
  })
  const kpis = useQuery({
    queryKey: ['ops', 'activity', 'kpis', { ...filters, page: 1, kpi: undefined }],
    queryFn: () => fetchKpis({ ...filters, page: 1, kpi: undefined }),
    placeholderData: keepPreviousData,
    refetchInterval: paused ? false : REFRESH_MS,
  })
  const newestId = feed.data?.page === 1 ? (feed.data.items[0]?.id ?? 0) : undefined
  const [seenTopId, setSeenTopId] = useState<number | undefined>(undefined)
  const baseline = newestId ?? seenTopId
  const fresh = useQuery({
    queryKey: ['ops', 'activity', 'new', filters, baseline],
    queryFn: () => fetchNewCount(filters, baseline ?? 0),
    enabled: !live && baseline !== undefined,
    refetchInterval: paused ? false : REFRESH_MS,
  })
  if (newestId !== undefined && newestId !== seenTopId) setSeenTopId(newestId)
  const newCount = !live ? (fresh.data?.count ?? 0) : 0

  const showNewest = () => {
    setPaused(false)
    set({ page: 1 })
    void feed.refetch()
  }

  return (
    <Page
      title="Ops dashboard"
      subtitle="Everything happening across the shop, admin, store, POS and ops apps. Request bodies, passwords, OTPs and secret values are never recorded."
      secondaryActions={
        <>
          {developer && (
            <ButtonLink to="/settings/audit" variant="secondary" icon="history">
              Audit log
            </ButtonLink>
          )}
          <a href={activityCsvUrl(filters)} className={buttonClass('secondary')} download>
            Export CSV
          </a>
        </>
      }
    >
      <section aria-label="Totals for the selected range" className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        <button
          type="button"
          onClick={() => set({ kpi: undefined })}
          aria-pressed={!filters.kpi}
          className="rounded-lg border border-line bg-white p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 aria-pressed:border-ink"
        >
          <span className="block text-xs text-ink/60">Total events</span>
          <span className="block text-xl font-semibold">{kpis.data?.total ?? '–'}</span>
        </button>
        {KPIS.map((k: Kpi) => (
          <button
            key={k}
            type="button"
            onClick={() => set({ kpi: filters.kpi === k ? undefined : k })}
            aria-pressed={filters.kpi === k}
            className="rounded-lg border border-line bg-white p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 aria-pressed:border-ink"
          >
            <span className="block text-xs text-ink/60">{KPI_LABELS[k]}</span>
            <span className={`block text-xl font-semibold ${(k === 'failedLogins' || k === 'securityEvents') && kpis.data?.[k] ? 'text-red-700' : ''}`}>
              {kpis.data?.[k] ?? '–'}
            </span>
          </button>
        ))}
      </section>
      {kpis.isError && <p className="mb-2 text-sm text-red-700">Could not load the totals.</p>}

      <Card>
        <form
          role="search"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault()
            set({ q: search.trim() || undefined })
          }}
        >
          <Field label="Date range">
            <Select value={filters.range} onChange={(e) => set({ range: e.target.value as Range })}>
              {RANGES.map((r) => (
                <option key={r} value={r}>
                  {RANGE_LABELS[r]}
                </option>
              ))}
            </Select>
          </Field>
          {filters.range === 'custom' && (
            <>
              <Field label="From">
                <Input type="date" value={filters.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} />
              </Field>
              <Field label="To">
                <Input type="date" value={filters.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} />
              </Field>
            </>
          )}
          <Field label="App">
            <Select value={filters.app ?? ''} onChange={(e) => set({ app: (e.target.value || undefined) as AppTag | undefined })}>
              <option value="">All apps</option>
              {APPS.map((a) => (
                <option key={a} value={a}>
                  {APP_LABELS[a]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Who">
            <Select value={filters.actor ?? ''} onChange={(e) => set({ actor: e.target.value || undefined })}>
              <option value="">Everyone</option>
              <option value="staff">All staff</option>
              <option value="customers">Customers</option>
              <option value="system">System</option>
              <option value="anonymous">Not signed in</option>
              {actors.data?.staff.map((s) => (
                <option key={s.id} value={`staff:${s.id}`}>
                  {s.name} ({ROLE_LABELS[s.role] ?? s.role})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Action">
            <Select
              value={filters.category ?? ''}
              onChange={(e) => set({ category: (e.target.value || undefined) as Category | undefined })}
            >
              <option value="">All actions</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Severity">
            <Select
              value={filters.severity ?? ''}
              onChange={(e) => set({ severity: (e.target.value || undefined) as Severity | undefined })}
            >
              <option value="">Any severity</option>
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {s.charAt(0) + s.slice(1).toLowerCase()}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Search">
            <Input
              type="search"
              value={search}
              placeholder="Order number, name, action…"
              maxLength={100}
              onChange={(e) => setSearch(e.target.value)}
            />
          </Field>
          <div className="flex items-end gap-2">
            <Button type="submit" variant="secondary" icon="search">
              Search
            </Button>
            <Button
              variant="plain"
              onClick={() => {
                setSearch('')
                setParams(new URLSearchParams())
              }}
            >
              Clear filters
            </Button>
          </div>
        </form>
      </Card>

      <div className="my-3 flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
          {paused ? 'Resume live updates' : 'Pause live updates'}
        </Button>
        <span className="text-sm text-ink/60" aria-live="polite">
          {paused ? 'Paused' : live ? 'Live: refreshes every 10 seconds' : 'Showing an older page'}
        </span>
        {newCount > 0 && (
          <button
            type="button"
            onClick={showNewest}
            className="rounded-full bg-ink px-3 py-1 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {newCount} new
          </button>
        )}
      </div>

      <Card flush>
        {feed.isPending ? (
          <LoadingState />
        ) : feed.isError ? (
          <ErrorState onRetry={() => feed.refetch()} />
        ) : feed.data.items.length === 0 ? (
          <EmptyState heading="No activity matches these filters" />
        ) : (
          <TableScroll label="Activity feed">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-ink/60">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">When</th>
                  <th scope="col" className="px-4 py-2 font-medium">Who</th>
                  <th scope="col" className="px-4 py-2 font-medium">App</th>
                  <th scope="col" className="px-4 py-2 font-medium">What happened</th>
                  <th scope="col" className="px-4 py-2 font-medium">Target</th>
                  <th scope="col" className="px-4 py-2 font-medium">Result</th>
                </tr>
              </thead>
              <tbody>
                {feed.data.items.map((row) => (
                  <tr key={row.id} className="border-b border-ink/5 align-top last:border-0">
                    <td className="whitespace-nowrap px-4 py-2">
                      <time dateTime={row.createdAt} title={exact.format(new Date(row.createdAt))}>
                        {relativeTime(row.createdAt)}
                      </time>
                    </td>
                    <td className="px-4 py-2">
                      <ActorCell row={row} />
                    </td>
                    <td className="px-4 py-2">
                      <Badge tone={row.app === 'system' ? 'neutral' : 'info'}>{APP_LABELS[row.app as AppTag] ?? row.app}</Badge>
                    </td>
                    <td className="px-4 py-2">
                      <span className="block">{row.summary}</span>
                      {row.fields.length > 0 && <span className="block text-xs text-ink/60">Fields: {row.fields.join(', ')}</span>}
                      <span className="block font-mono text-xs text-ink/50">
                        {row.method} {row.route}
                      </span>
                    </td>
                    <td className="px-4 py-2">
                      <TargetCell row={row} origins={actors.data?.origins} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-2">
                      <span className="flex flex-col items-start gap-1">
                        {row.ok ? (
                          <span className="text-ink/70">OK</span>
                        ) : (
                          <span className="font-medium text-red-700">Failed ({row.status})</span>
                        )}
                        {row.severity === 'SECURITY' && <Badge tone="critical">Security</Badge>}
                        {row.severity === 'WARNING' && <Badge tone="warning">Warning</Badge>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </Card>
      {feed.data && feed.data.total > 0 && (
        <Pagination
          page={filters.page}
          pageSize={PAGE_SIZE}
          total={feed.data.total}
          noun="events"
          onPage={(p) => set({ page: p })}
        />
      )}
    </Page>
  )
}
