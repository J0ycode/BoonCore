import type { ReactNode } from 'react'

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'critical' | 'attention' | 'new'

const tones: Record<BadgeTone, string> = {
  neutral: 'bg-line/70 text-ink/80',
  info: 'bg-info-bg text-info',
  success: 'bg-success-bg text-success',
  warning: 'bg-warning-bg text-warning',
  critical: 'bg-critical-bg text-critical',
  attention: 'bg-attention-bg text-attention',
  new: 'bg-indigo-50 text-indigo',
}

const dots: Record<BadgeTone, string> = {
  neutral: 'bg-ink/40',
  info: 'bg-sky',
  success: 'bg-leaf',
  warning: 'bg-tangerine',
  critical: 'bg-berry',
  attention: 'bg-[#e0b400]',
  new: 'bg-indigo',
}

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${tones[tone]}`}>
      <span aria-hidden="true" className={`size-1.5 rounded-full ${dots[tone]}`} />
      {children}
    </span>
  )
}
