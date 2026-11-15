import type { DevRequest } from './api.tsx'

export const METRICS = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB'] as const
export type Metric = (typeof METRICS)[number]
export type Rating = 'good' | 'needs-improvement' | 'poor'

/** Google's Core Web Vitals thresholds at p75: at or below `good` is good, above `poor` is poor. CLS is unitless. */
export const THRESHOLDS: Record<Metric, { good: number; poor: number; label: string }> = {
  LCP: { good: 2500, poor: 4000, label: 'Largest contentful paint' },
  INP: { good: 200, poor: 500, label: 'Interaction to next paint' },
  CLS: { good: 0.1, poor: 0.25, label: 'Cumulative layout shift' },
  FCP: { good: 1800, poor: 3000, label: 'First contentful paint' },
  TTFB: { good: 800, poor: 1800, label: 'Time to first byte' },
}

export function rate(metric: Metric, value: number): Rating {
  const t = THRESHOLDS[metric]
  if (value <= t.good) return 'good'
  return value <= t.poor ? 'needs-improvement' : 'poor'
}

export const ratingLabel: Record<Rating, string> = { good: 'Good', 'needs-improvement': 'Needs improvement', poor: 'Poor' }
export const ratingTone = { good: 'success', 'needs-improvement': 'warning', poor: 'critical' } as const

export function formatMetric(metric: Metric, value: number | null) {
  if (value === null) return '—'
  if (metric === 'CLS') return value.toFixed(3)
  return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`
}

export const formatMs = (ms: number | null) => (ms === null ? '—' : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`)
export const formatPct = (pct: number | null) => (pct === null ? '—' : `${pct}%`)

export function formatBytes(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = bytes
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

export function formatUptime(seconds: number) {
  const d = Math.floor(seconds / 86_400)
  const h = Math.floor((seconds % 86_400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`
}

export const RANGES = ['24h', '7d', '30d'] as const
export type Range = (typeof RANGES)[number]
const RANGE_MS: Record<Range, number> = { '24h': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000 }

export const parseRange = (value: string | null): Range => (RANGES as readonly string[]).includes(value ?? '') ? (value as Range) : '24h'

export function rangeQuery(range: Range, now = Date.now()) {
  return new URLSearchParams({ from: new Date(now - RANGE_MS[range]).toISOString(), to: new Date(now).toISOString() })
}

/** The five systems, plus "other" for API calls that came from none of them (direct API use, scripts). */
export const APPS = ['shop', 'admin', 'store', 'pos', 'ops'] as const
export type App = (typeof APPS)[number]
export type AppTag = App | 'other'
export const APP_TAGS = [...APPS, 'other'] as const
export const appLabels: Record<AppTag, string> = { shop: 'Shop', admin: 'Admin', store: 'Store', pos: 'POS', ops: 'Ops', other: 'Other' }

/** System switcher value: one system, or 'all'. */
export type AppFilter = 'all' | App
export const APP_FILTERS: readonly AppFilter[] = ['all', ...APPS]
export const parseAppFilter = (value: string | null): AppFilter => (APP_FILTERS as readonly string[]).includes(value ?? '') ? (value as AppFilter) : 'all'

/** from/to for the range, plus app unless every system is selected. */
export function devQuery(range: Range, app: AppFilter, now = Date.now()) {
  const q = rangeQuery(range, now)
  if (app !== 'all') q.set('app', app)
  return q
}

const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
export const formatDateTime = (iso: string) => dateTime.format(new Date(iso))

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
/** Paise to whole rupees, e.g. 129950 to "₹1,300". */
export const formatRupees = (paise: number) => inr.format(paise / 100)

export type VitalSummary = {
  metric: Metric
  samples: number
  p75: number | null
  goodPct: number | null
  needsImprovementPct: number | null
  poorPct: number | null
}
export type ApiTotals = {
  requests: number
  errors5xx: number
  errors4xx: number
  errorRatePct: number | null
  p95Ms: number | null
  avgMs: number | null
}
export type DevSummary = {
  webVitals: VitalSummary[]
  api: ApiTotals
  business: {
    ordersToday: number
    checkoutsCreated: number
    checkoutsPaid: number
    checkoutSuccessPct: number | null
    cashfreeFailures: number
    pendingOtp: number
  }
}
export type RumReport = {
  bucket: 'hour' | 'day'
  metrics: VitalSummary[]
  routes: { route: string; samples: number; p75: Record<Metric, number | null> }[]
  trend: { t: string; p75: Record<Metric, number | null> }[]
}
export type ApiReport = {
  bucket: 'hour' | 'day'
  totals: ApiTotals
  routes: {
    method: string
    route: string
    requests: number
    errors5xx: number
    errors4xx: number
    errorRatePct: number
    p95Ms: number | null
    p99Ms: number | null
    avgMs: number | null
    maxMs: number | null
  }[]
  trend: { t: string; requests: number; errors5xx: number; p95Ms: number | null }[]
}
export type Health = {
  process: {
    uptimeSeconds: number
    rssBytes: number
    heapUsedBytes: number
    heapTotalBytes: number
    eventLoopDelayMs: { p50: number; p99: number; max: number }
    nodeVersion: string
    version: string
  }
  host: {
    loadAvg: number[]
    cpuCount: number
    totalMemBytes: number
    freeMemBytes: number
    disk: { path: string; totalBytes: number; freeBytes: number; usedBytes: number } | null
  }
  db: {
    sizeBytes: number
    connections: { total: number; active: number }
    cacheHitRatio: number | null
    tables: { name: string; bytes: number; rows: number }[]
    rowCounts: { orders: number; products: number; customers: number }
    slowQueries: { query: string; calls: number; meanMs: number; totalMs: number }[] | null
  }
}
export type ApiErrorEntry = { id: number; app: AppTag; method: string; route: string; status: number; message: string; createdAt: string }

export type SystemRow = {
  app: AppTag
  api: ApiTotals
  rum: { samples: number; p75: Record<Metric, number | null>; samplesByMetric: Record<Metric, number> }
}

type Sales = { orders: number; revenue: number }
export type BusinessPeriod = {
  period: 'today' | '7d' | '30d'
  from: string
  website: Sales
  pos: Sales & { byShop: { locationId: number | null; name: string; orders: number; revenue: number }[] }
  transfers: { sent: number; received: number }
  newCustomers: number
  otpRequests: number
}
export type BusinessReport = {
  periods: BusinessPeriod[]
  lowStock: { locationId: number; name: string; code: string; count: number }[]
  cms: {
    banners: { total: number; active: number }
    sections: { total: number; active: number }
    pages: { total: number; published: number }
    posts: { total: number; published: number }
  }
}

export const devKeys = {
  summary: (range: Range, app: AppFilter) => ['admin', 'dev', 'summary', range, app] as const,
  rum: (range: Range, app: AppFilter, device: string) => ['admin', 'dev', 'rum', range, app, device] as const,
  api: (range: Range, app: AppFilter) => ['admin', 'dev', 'api', range, app] as const,
  health: ['admin', 'dev', 'health'] as const,
  errors: (range: Range, app: AppFilter) => ['admin', 'dev', 'errors', range, app] as const,
  apps: (range: Range) => ['admin', 'dev', 'apps', range] as const,
  business: ['admin', 'dev', 'business'] as const,
}

export const fetchDevSummary = (req: DevRequest, range: Range, app: AppFilter) => req<DevSummary>(`/dev/summary?${devQuery(range, app)}`)

export function fetchRum(req: DevRequest, range: Range, app: AppFilter, device: string) {
  const q = devQuery(range, app)
  if (device) q.set('device', device)
  return req<RumReport>(`/dev/rum?${q}`)
}

export const fetchApiReport = (req: DevRequest, range: Range, app: AppFilter) => req<ApiReport>(`/dev/api?${devQuery(range, app)}`)
export const fetchHealth = async (req: DevRequest) => (await req<{ health: Health }>('/dev/health')).health
export const fetchDevErrors = async (req: DevRequest, range: Range, app: AppFilter) =>
  (await req<{ errors: ApiErrorEntry[] }>(`/dev/errors?${devQuery(range, app)}`)).errors
export const fetchSystems = async (req: DevRequest, range: Range) => (await req<{ apps: SystemRow[] }>(`/dev/apps?${rangeQuery(range)}`)).apps
export const fetchBusiness = (req: DevRequest) => req<BusinessReport>('/dev/business')
