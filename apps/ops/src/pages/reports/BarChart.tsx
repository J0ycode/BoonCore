import { formatPaise } from '../../lib/format.ts'

export type BarSeries = { key: string; label: string; className: string }

/**
 * Stacked vertical bars in plain SVG. Decorative for screen readers (aria-hidden):
 * every chart is paired with a data table holding the same numbers.
 */
export function BarChart({ rows, series }: { rows: { label: string; values: Record<string, number> }[]; series: BarSeries[] }) {
  const totals = rows.map((r) => series.reduce((sum, s) => sum + (r.values[s.key] ?? 0), 0))
  const max = Math.max(1, ...totals)
  const width = 640
  const height = 200
  const gap = rows.length > 40 ? 1 : 4
  const barWidth = Math.max(2, (width - gap * rows.length) / Math.max(1, rows.length))
  const labelEvery = Math.ceil(rows.length / 8)

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height + 24}`} className="h-auto w-full" aria-hidden="true">
        <line x1={0} x2={width} y1={height} y2={height} className="stroke-ink/20" />
        {rows.map((r, i) => {
          const x = i * (barWidth + gap)
          let y = height
          return (
            <g key={r.label}>
              {series.map((s) => {
                const h = ((r.values[s.key] ?? 0) / max) * (height - 8)
                y -= h
                return <rect key={s.key} x={x} y={y} width={barWidth} height={h} className={s.className}><title>{`${r.label} ${s.label}: ${formatPaise(r.values[s.key] ?? 0)}`}</title></rect>
              })}
              {i % labelEvery === 0 && (
                <text x={x} y={height + 16} className="fill-ink/60 text-[11px]">{r.label}</text>
              )}
            </g>
          )
        })}
      </svg>
      <ul className="mt-2 flex gap-4 text-xs" aria-hidden="true">
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <svg viewBox="0 0 10 10" className="size-3"><rect width={10} height={10} className={s.className} /></svg>
            {s.label}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Horizontal bars with the value written next to each bar, so no information is colour or chart only. */
export function HBars({ rows, format = formatPaise }: { rows: { key: string; label: string; value: number }[]; format?: (n: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <ul className="space-y-2 text-sm">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="flex justify-between gap-2">
            <span className="truncate">{r.label}</span>
            <span className="font-medium">{format(r.value)}</span>
          </div>
          <div className="mt-1 h-2 rounded bg-ink/5" aria-hidden="true">
            <div className="h-2 origin-left rounded bg-tangerine" style={{ transform: `scaleX(${r.value / max})` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}
