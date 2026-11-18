import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { Badge, Tabs } from '@boon/ui'
import {
  APP_FILTERS,
  appLabels,
  formatDateTime,
  formatMetric,
  parseAppFilter,
  parseRange,
  rate,
  ratingLabel,
  ratingTone,
  RANGES,
  THRESHOLDS,
  type AppFilter,
  type Range,
  type VitalSummary,
} from './dev.ts'

const rangeLabels: Record<Range, string> = { '24h': 'Last 24 hours', '7d': 'Last 7 days', '30d': 'Last 30 days' }

/** Range lives in the URL (?range=7d) so it survives reloads and moves between developer pages. */
export function useRange(): [Range, (r: Range) => void] {
  const [params, setParams] = useSearchParams()
  const range = parseRange(params.get('range'))
  const setRange = (r: Range) =>
    setParams((p) => {
      p.set('range', r)
      return p
    })
  return [range, setRange]
}

export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return <Tabs label="Time range" items={RANGES.map((id) => ({ id, label: rangeLabels[id] }))} value={value} onChange={onChange} />
}

/** Selected system in the URL (?app=pos); absent or unknown means every system. Kept across developer pages like the range. */
export function useAppFilter(): [AppFilter, (a: AppFilter) => void] {
  const [params, setParams] = useSearchParams()
  const app = parseAppFilter(params.get('app'))
  const setApp = (a: AppFilter) =>
    setParams((p) => {
      if (a === 'all') p.delete('app')
      else p.set('app', a)
      return p
    })
  return [app, setApp]
}

export function AppPicker({ value, onChange }: { value: AppFilter; onChange: (a: AppFilter) => void }) {
  return (
    <Tabs
      label="System"
      items={APP_FILTERS.map((id) => ({ id, label: id === 'all' ? 'All systems' : appLabels[id] }))}
      value={value}
      onChange={onChange}
    />
  )
}

/** System label for headings, e.g. "POS" or "all systems". */
export const appScope = (app: AppFilter) => (app === 'all' ? 'all systems' : appLabels[app])

export const thClass = 'px-4 py-2'
export const theadClass = 'border-b border-line bg-mist/70 text-xs font-semibold text-ink/70'
export const trClass = 'border-b border-ink/5 last:border-0'
export const tdClass = 'px-4 py-2 tabular-nums'

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'warning' | 'critical' }) {
  const color = tone === 'critical' ? 'text-critical' : tone === 'warning' ? 'text-warning' : ''
  return (
    <div className="rounded-xl border border-line bg-surface p-4 shadow-card">
      <dt className="text-sm text-ink/70">{label}</dt>
      <dd className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>{value}</dd>
    </div>
  )
}

export function VitalCards({ vitals }: { vitals: VitalSummary[] }) {
  return (
    <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
      {vitals.map((v) => {
        const rating = v.p75 === null ? null : rate(v.metric, v.p75)
        return (
          <div key={v.metric} className="rounded-xl border border-line bg-surface p-4 shadow-card">
            <dt className="text-sm text-ink/70">
              <abbr title={THRESHOLDS[v.metric].label} className="no-underline">{v.metric}</abbr> p75
            </dt>
            <dd className="mt-1 flex items-center gap-2">
              <span className="text-2xl font-semibold tabular-nums">{formatMetric(v.metric, v.p75)}</span>
              {rating && <Badge tone={ratingTone[rating]}>{ratingLabel[rating]}</Badge>}
            </dd>
            <dd className="mt-1 text-xs text-ink/60">
              {v.samples ? `${v.samples} samples · ${v.goodPct}% good · ${v.poorPct}% poor` : 'No samples yet'}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

/** `color` is a theme CSS variable such as var(--color-indigo). */
export type ChartSeries = { label: string; color: string; values: (number | null)[] }

const W = 600
const H = 160
const PAD = 4

const axisTime = (iso: string, bucket: 'hour' | 'day') =>
  new Intl.DateTimeFormat('en-IN', bucket === 'hour' ? { hour: 'numeric' } : { day: 'numeric', month: 'short' }).format(new Date(iso))

/**
 * Small SVG line chart. The drawing is decorative for screen readers: the same numbers are in the table below it,
 * which sighted users can open too.
 */
export function LineChart({ title, times, bucket, series, format, threshold }: {
  title: string
  times: string[]
  bucket: 'hour' | 'day'
  series: ChartSeries[]
  format: (v: number | null) => string
  threshold?: number
}) {
  if (times.length === 0) return <p className="px-4 py-6 text-sm text-ink/60">No data in this range.</p>
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null))
  const max = Math.max(threshold ?? 0, ...all, 0) || 1
  const x = (i: number) => (times.length === 1 ? W / 2 : PAD + (i * (W - 2 * PAD)) / (times.length - 1))
  const y = (v: number) => H - PAD - (v / max) * (H - 2 * PAD)
  const path = (values: (number | null)[]) =>
    values.reduce((d, v, i) => (v === null ? d : `${d}${d && values[i - 1] !== null ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`), '')

  return (
    <figure className="px-4 py-3">
      <figcaption className="sr-only">{title}</figcaption>
      <div className="flex flex-wrap gap-4 text-xs text-ink/70" aria-hidden="true">
        {series.map((s) => (
          <span key={s.label} className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
        <span className="ml-auto">max {format(max)}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 h-40 w-full" preserveAspectRatio="none" aria-hidden="true">
        {threshold !== undefined && (
          <line x1={0} x2={W} y1={y(threshold)} y2={y(threshold)} stroke="var(--color-success)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
        )}
        {series.map((s) => (
          <g key={s.label}>
            <path d={path(s.values)} fill="none" stroke={s.color} strokeWidth={2} vectorEffect="non-scaling-stroke" />
            {s.values.map((v, i) => v !== null && (s.values[i - 1] ?? null) === null && (s.values[i + 1] ?? null) === null && (
              <circle key={times[i]} cx={x(i)} cy={y(v)} r={3} fill={s.color} />
            ))}
          </g>
        ))}
      </svg>
      <div className="flex justify-between text-xs text-ink/60" aria-hidden="true">
        <span>{axisTime(times[0], bucket)}</span>
        <span>{axisTime(times[times.length - 1], bucket)}</span>
      </div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-ink/70">Show values</summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{title}</caption>
            <thead className={theadClass}>
              <tr>
                <th scope="col" className={thClass}>Time</th>
                {series.map((s) => <th key={s.label} scope="col" className={`${thClass} text-right`}>{s.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {times.map((t, i) => (
                <tr key={t} className={trClass}>
                  <th scope="row" className={`${tdClass} font-normal`}>{formatDateTime(t)}</th>
                  {series.map((s) => <td key={s.label} className={`${tdClass} text-right`}>{format(s.values[i])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  )
}
