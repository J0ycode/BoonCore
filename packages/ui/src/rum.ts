import { onCLS, onFCP, onINP, onLCP, onTTFB, type Metric } from 'web-vitals'

/** The systems that report Web Vitals; the API rejects any other name. */
export type RumApp = 'shop' | 'admin' | 'store' | 'pos' | 'ops'

/** Same breakpoint as Tailwind's `md`: below it the visitor counts as mobile. */
export const deviceClass = (width: number) => (width < 768 ? 'mobile' : 'desktop')

/** Joins the matched route paths into a pattern such as /p/:slug, so no slug, order number or query is ever sent. */
export function routePattern(matches: readonly { route: { path?: string } }[]) {
  const parts = matches.map((m) => m.route.path).filter((p): p is string => !!p && p !== '/')
  return `/${parts.join('/')}`.replace(/\/+/g, '/')
}

/** Reads a sample rate such as VITE_RUM_SAMPLE (0 to 1, default 1). Anything invalid falls back to 1. */
export function sampleRate(raw: string | undefined) {
  if (raw === undefined || raw === '') return 1
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 1
}

type Connection = { effectiveType?: string }

export function rumPayload(app: RumApp, metric: Pick<Metric, 'name' | 'value' | 'rating' | 'navigationType'>, route: string) {
  const connection = (navigator as Navigator & { connection?: Connection }).connection?.effectiveType
  return {
    app,
    metric: metric.name,
    value: Math.round(metric.value * (metric.name === 'CLS' ? 10_000 : 1)) / (metric.name === 'CLS' ? 10_000 : 1),
    rating: metric.rating,
    route,
    device: deviceClass(window.innerWidth),
    ...(connection && ['slow-2g', '2g', '3g', '4g'].includes(connection) && { connection }),
    navType: metric.navigationType,
  }
}

/**
 * Reports Core Web Vitals for this page load to POST /api/rum, tagged with the app. Sent as text/plain so sendBeacon
 * needs no CORS preflight. The route is the landing page's pattern from the router matches (never the URL): these
 * metrics describe the hard page load the user started on. No IP, user or query data is included.
 */
export function startRum({ app, matches, sample }: {
  app: RumApp
  matches: readonly { route: { path?: string } }[]
  /** Raw sample-rate setting, e.g. import.meta.env.VITE_RUM_SAMPLE. */
  sample?: string
}) {
  if (typeof navigator.sendBeacon !== 'function') return
  if (Math.random() >= sampleRate(sample)) return
  const route = routePattern(matches)
  const send = (metric: Metric) => {
    const blob = new Blob([JSON.stringify(rumPayload(app, metric, route))], { type: 'text/plain' })
    navigator.sendBeacon('/api/rum', blob)
  }
  onLCP(send)
  onINP(send)
  onCLS(send)
  onFCP(send)
  onTTFB(send)
}
