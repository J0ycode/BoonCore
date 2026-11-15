import { formatDate, statusLabels, type TimelineEntry } from '../lib/orders.ts'

export function OrderTimeline({ timeline }: { timeline: TimelineEntry[] }) {
  if (timeline.length === 0) return <p className="text-sm text-muted">No status updates yet.</p>
  return (
    <ol className="relative ml-2 border-l-2 border-leaf/40">
      {timeline.map((t, i) => (
        <li key={`${t.status}-${t.at}`} className="relative pb-5 pl-5 last:pb-0">
          <span
            aria-hidden
            className={`absolute -left-[7px] top-1 size-3 rounded-full ${i === timeline.length - 1 ? 'bg-leaf' : 'bg-leaf/40'}`}
          />
          <p className="text-sm font-semibold">{statusLabels[t.status] ?? t.status}</p>
          <p className="text-xs text-muted">
            <time dateTime={t.at}>{formatDate(t.at)}</time>
          </p>
        </li>
      ))}
    </ol>
  )
}
