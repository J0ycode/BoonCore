import { request } from './api.ts'

export const RANGES = ['today', '7d', '30d', 'custom'] as const
export type Range = (typeof RANGES)[number]
export const APPS = ['shop', 'admin', 'store', 'pos', 'ops', 'system', 'other'] as const
export type AppTag = (typeof APPS)[number]
export const CATEGORIES = [
  'auth',
  'orders',
  'payments',
  'pos',
  'stock',
  'products',
  'cms',
  'settings',
  'staff',
  'customers',
  'deletes',
  'attendance',
  'other',
] as const
export type Category = (typeof CATEGORIES)[number]
export const SEVERITIES = ['INFO', 'WARNING', 'SECURITY'] as const
export type Severity = (typeof SEVERITIES)[number]
export const KPIS = [
  'staffLogins',
  'failedLogins',
  'ordersPlaced',
  'posBills',
  'deletes',
  'settingsChanges',
  'securityEvents',
] as const
export type Kpi = (typeof KPIS)[number]

export const APP_LABELS: Record<AppTag, string> = {
  shop: 'Shop',
  admin: 'Admin',
  store: 'Store',
  pos: 'POS',
  ops: 'Ops',
  system: 'System',
  other: 'API',
}
export const CATEGORY_LABELS: Record<Category, string> = {
  auth: 'Sign-ins',
  orders: 'Orders',
  payments: 'Payments',
  pos: 'POS',
  stock: 'Stock',
  products: 'Products',
  cms: 'CMS',
  settings: 'Settings & credentials',
  staff: 'Staff',
  customers: 'Customers',
  deletes: 'Deletes',
  attendance: 'Attendance',
  other: 'Other',
}
export const KPI_LABELS: Record<Kpi, string> = {
  staffLogins: 'Staff logins',
  failedLogins: 'Failed logins',
  ordersPlaced: 'Orders placed',
  posBills: 'POS bills',
  deletes: 'Deletes',
  settingsChanges: 'Settings changes',
  securityEvents: 'Security events',
}

/** Feed filters. Everything except `range` is optional; `actor` is staff | customers | system | anonymous | staff:<id>. */
export type ActivityFilters = {
  range: Range
  from?: string
  to?: string
  app?: AppTag
  actor?: string
  category?: Category
  severity?: Severity
  kpi?: Kpi
  q?: string
  page: number
}

export const DEFAULT_FILTERS: ActivityFilters = { range: 'today', page: 1 }

const oneOf = <T extends string>(list: readonly T[], value: string | null): T | undefined =>
  value !== null && (list as readonly string[]).includes(value) ? (value as T) : undefined
const YMD = /^\d{4}-\d{2}-\d{2}$/
const ACTOR = /^(staff|customers|system|anonymous|staff:\d{1,9})$/

/** URL search params to filters. Unknown or malformed values are dropped, so a hand-edited URL never breaks the page. */
export function filtersFromParams(params: URLSearchParams): ActivityFilters {
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  const actor = params.get('actor') ?? ''
  const q = params.get('q')?.trim().slice(0, 100)
  const page = Number(params.get('page'))
  return {
    range: oneOf(RANGES, params.get('range')) ?? DEFAULT_FILTERS.range,
    ...(YMD.test(from) && { from }),
    ...(YMD.test(to) && { to }),
    ...(oneOf(APPS, params.get('app')) && { app: oneOf(APPS, params.get('app')) }),
    ...(ACTOR.test(actor) && { actor }),
    ...(oneOf(CATEGORIES, params.get('category')) && { category: oneOf(CATEGORIES, params.get('category')) }),
    ...(oneOf(SEVERITIES, params.get('severity')) && { severity: oneOf(SEVERITIES, params.get('severity')) }),
    ...(oneOf(KPIS, params.get('kpi')) && { kpi: oneOf(KPIS, params.get('kpi')) }),
    ...(q && { q }),
    page: Number.isInteger(page) && page > 1 ? page : 1,
  }
}

/** Filters to search params, omitting defaults so URLs stay short. `from`/`to` only apply to a custom range. */
export function filtersToParams(f: ActivityFilters, opts: { page?: boolean } = {}): URLSearchParams {
  const p = new URLSearchParams()
  if (f.range !== DEFAULT_FILTERS.range) p.set('range', f.range)
  if (f.range === 'custom') {
    if (f.from) p.set('from', f.from)
    if (f.to) p.set('to', f.to)
  }
  if (f.app) p.set('app', f.app)
  if (f.actor) p.set('actor', f.actor)
  if (f.category) p.set('category', f.category)
  if (f.severity) p.set('severity', f.severity)
  if (f.kpi) p.set('kpi', f.kpi)
  if (f.q) p.set('q', f.q)
  if (opts.page !== false && f.page > 1) p.set('page', String(f.page))
  return p
}

/** Applies a change and goes back to page 1 unless the change is the page itself. */
export function updateFilters(f: ActivityFilters, change: Partial<ActivityFilters>): ActivityFilters {
  const merged: Record<string, unknown> = { ...f, page: 1, ...change }
  const kept = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== undefined && v !== ''))
  return { ...kept, range: (kept.range as Range | undefined) ?? DEFAULT_FILTERS.range, page: (kept.page as number | undefined) ?? 1 }
}

/** API query: always sends the range so the server and the URL agree on the default. */
function apiQuery(f: ActivityFilters, extra: Record<string, string> = {}) {
  const p = filtersToParams(f, { page: false })
  p.set('range', f.range)
  p.set('page', String(f.page))
  for (const [k, v] of Object.entries(extra)) p.set(k, v)
  return p.toString()
}

export type ActivityRow = {
  id: number
  createdAt: string
  actorType: 'STAFF' | 'CUSTOMER' | 'SYSTEM' | 'ANONYMOUS'
  actorId: number | null
  actorName: string | null
  actorRole: string | null
  customerId: number | null
  app: AppTag | string
  method: string
  route: string
  category: Category | string
  targetType: string | null
  targetId: string | null
  status: number
  ok: boolean
  severity: Severity
  summary: string
  fields: string[]
  ip: string | null
  userAgent: string | null
}

export const PAGE_SIZE = 50

export const fetchActivity = (f: ActivityFilters) =>
  request<{ items: ActivityRow[]; total: number; page: number; pageSize: number }>(
    'GET',
    `/activity?${apiQuery(f, { pageSize: String(PAGE_SIZE) })}`,
  )

export const fetchNewCount = (f: ActivityFilters, afterId: number) =>
  request<{ count: number }>('GET', `/activity/new-count?${apiQuery({ ...f, page: 1 }, { afterId: String(afterId) })}`)

export const fetchKpis = (f: ActivityFilters) =>
  request<Record<Kpi | 'total', number>>('GET', `/activity/kpis?${apiQuery({ ...f, page: 1 })}`)

export type Origins = Record<'shop' | 'admin' | 'store' | 'pos' | 'ops', string>
export const fetchActors = () =>
  request<{ staff: { id: number; name: string; role: string }[]; origins: Origins }>('GET', '/activity/actors')

export const activityCsvUrl = (f: ActivityFilters) => `/api/admin/activity/export.csv?${apiQuery({ ...f, page: 1 })}`

/** Where a row's target lives: an in-app ops path (`internal`) or a full URL in the admin app. */
export function targetLink(row: Pick<ActivityRow, 'targetType' | 'targetId'>, origins: Origins | undefined) {
  const id = row.targetId
  if (!id) return null
  const enc = encodeURIComponent(id)
  if (row.targetType === 'Customer' && /^\d+$/.test(id)) return { internal: true, href: `/customers/${enc}` }
  if (row.targetType === 'User') return { internal: true, href: '/staff' }
  if (!origins) return null
  if (row.targetType === 'Order') return { internal: false, href: `${origins.admin}/orders/${enc}` }
  if (row.targetType === 'Product' && /^\d+$/.test(id)) return { internal: false, href: `${origins.admin}/products/${enc}` }
  return null
}

export function initials(name: string | null) {
  if (!name) return '?'
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?'
}

const rtf = new Intl.RelativeTimeFormat('en-IN', { numeric: 'auto' })

/** "2 minutes ago" style label; falls back to days for anything older than a day. */
export function relativeTime(iso: string, now = Date.now()) {
  const sec = Math.round((new Date(iso).getTime() - now) / 1000)
  const abs = Math.abs(sec)
  if (abs < 45) return 'just now'
  if (abs < 3600) return rtf.format(Math.round(sec / 60), 'minute')
  if (abs < 86_400) return rtf.format(Math.round(sec / 3600), 'hour')
  return rtf.format(Math.round(sec / 86_400), 'day')
}
