import type { ReactNode } from 'react'
import { Badge, type BadgeTone } from './Badge.tsx'
import { Skeleton } from './States.tsx'

type Trend = { value: string; direction: 'up' | 'down' | 'flat'; /** Whether "up" is good news (sales) or bad (returns). */ goodWhen?: 'up' | 'down'; label?: string }

/** One KPI: label, big tabular value and an optional trend line. */
export function StatCard({ label, value, hint, trend, loading }: { label: ReactNode; value: ReactNode; hint?: ReactNode; trend?: Trend; loading?: boolean }) {
  const good = trend && trend.direction !== 'flat' && trend.direction === (trend.goodWhen ?? 'up')
  const tone = !trend || trend.direction === 'flat' ? 'text-muted' : good ? 'text-success' : 'text-critical'
  const arrow = trend?.direction === 'up' ? '▲' : trend?.direction === 'down' ? '▼' : '–'
  return (
    <div className="min-w-0 rounded-card border border-line bg-surface p-card shadow-card">
      <p className="text-caption font-medium text-muted">{label}</p>
      {loading ? <Skeleton className="mt-2 h-7 w-24" /> : <p className="mt-1 truncate text-display tracking-tight text-ink tabular-nums">{value}</p>}
      {trend && !loading && (
        <p className={`mt-1 text-caption font-medium tabular-nums ${tone}`}>
          <span aria-hidden="true">{arrow} </span>
          <span className="sr-only">{trend.direction === 'up' ? 'Up' : trend.direction === 'down' ? 'Down' : 'No change'} </span>
          {trend.value}
          {trend.label && <span className="font-normal text-muted"> {trend.label}</span>}
        </p>
      )}
      {hint && !trend && <p className="mt-1 text-caption text-muted">{hint}</p>}
    </div>
  )
}

/** Responsive KPI grid: 2 across on phones, up to 4 on desktop. */
export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{children}</div>
}

/** Status words used across the apps, mapped once so the same status always has the same colour. */
const statusTones: Record<string, BadgeTone> = {
  paid: 'success', completed: 'success', delivered: 'success', received: 'success', active: 'success', approved: 'success', verified: 'success', present: 'success', live: 'success', published: 'success',
  pending: 'attention', draft: 'neutral', open: 'info', sent: 'info', shipped: 'info', processing: 'info', in_transit: 'info', packed: 'info',
  cancelled: 'critical', canceled: 'critical', declined: 'critical', rejected: 'critical', failed: 'critical', refunded: 'warning', returned: 'warning', absent: 'critical',
  low: 'warning', out_of_stock: 'critical', inactive: 'neutral', archived: 'neutral', hidden: 'neutral', new: 'new',
}

export const statusTone = (status: string): BadgeTone => statusTones[status.toLowerCase().replace(/[\s-]+/g, '_')] ?? 'neutral'

/** A status pill whose colour follows the status word, e.g. "PAID" or "Out of stock". */
export function StatusBadge({ status, label, tone }: { status: string; label?: ReactNode; tone?: BadgeTone }) {
  const text = label ?? status.charAt(0).toUpperCase() + status.slice(1).toLowerCase().replace(/_/g, ' ')
  return <Badge tone={tone ?? statusTone(status)}>{text}</Badge>
}
