import type { ReactNode } from 'react'
import { Button, Spinner } from './Button.tsx'
import { Icon, type IconName } from './Icon.tsx'

export function EmptyState({ heading, children, action, icon = 'search' }: { heading: ReactNode; children?: ReactNode; action?: ReactNode; icon?: IconName }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <span className="mb-4 inline-flex size-12 items-center justify-center rounded-full bg-mist text-ink/50" aria-hidden="true">
        <Icon name={icon} className="size-6" />
      </span>
      <h2 className="text-base font-semibold">{heading}</h2>
      {children && <div className="mt-1 max-w-md text-sm text-ink/60">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <p role="status" className="flex items-center justify-center gap-2 px-6 py-10 text-sm text-ink/60">
      <Spinner />
      {label}
    </p>
  )
}

export function ErrorState({ message = 'Could not load this. Check your connection and try again.', onRetry }: { message?: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-6 py-10 text-center text-sm">
      <p className="flex items-center gap-2 text-critical">
        <Icon name="alert" />
        {message}
      </p>
      {onRetry && <Button onClick={onRetry}>Try again</Button>}
    </div>
  )
}

export type BannerTone = 'critical' | 'warning' | 'info' | 'success'

const bannerStyles: Record<BannerTone, { box: string; icon: IconName }> = {
  critical: { box: 'border-critical/25 bg-critical-bg text-critical', icon: 'alert' },
  warning: { box: 'border-warning/25 bg-warning-bg text-warning', icon: 'alert' },
  info: { box: 'border-info/25 bg-info-bg text-info', icon: 'info' },
  success: { box: 'border-success/25 bg-success-bg text-success', icon: 'check' },
}

/** Inline banner for a failed save or a warning above a form. */
export function Banner({ tone = 'critical', title, children }: { tone?: BannerTone; title?: ReactNode; children?: ReactNode }) {
  const { box, icon } = bannerStyles[tone]
  return (
    <div role={tone === 'critical' ? 'alert' : 'status'} className={`flex gap-2.5 rounded-lg border px-3 py-2.5 text-sm ${box}`}>
      <Icon name={icon} className="mt-px size-4.5" />
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        {children}
      </div>
    </div>
  )
}

/** Grey placeholder block shown while content loads. */
export function Skeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return <span aria-hidden="true" className={`block animate-pulse-soft rounded-md bg-line/80 ${className}`} />
}

/** Full-viewport loading or error state, used before the app shell can render. */
export function FullPageState({ children }: { children: ReactNode }) {
  return <div className="flex min-h-screen items-center justify-center p-6">{children}</div>
}
