import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Icon } from './Icon.tsx'

type PageProps = {
  title: ReactNode
  subtitle?: ReactNode
  /** Shows a back arrow linking here, e.g. "/orders". */
  backTo?: string
  backLabel?: string
  /** Badges next to the title, e.g. an order status. */
  titleMeta?: ReactNode
  /** Usually one primary Button/ButtonLink. */
  primaryAction?: ReactNode
  secondaryActions?: ReactNode
  /** Narrow pages are for forms and detail views. */
  narrow?: boolean
  children: ReactNode
}

export function Page({ title, subtitle, backTo, backLabel = 'Back', titleMeta, primaryAction, secondaryActions, narrow, children }: PageProps) {
  return (
    <div className={`mx-auto w-full min-w-0 ${narrow ? 'max-w-4xl' : 'max-w-6xl'}`}>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          {backTo && (
            <Link
              to={backTo}
              className="-ml-1 inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-line bg-white text-ink/70 shadow-card hover:bg-mist hover:text-ink"
              aria-label={backLabel}
              title={backLabel}
            >
              <Icon name="back" className="size-4" />
            </Link>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl leading-8 font-semibold text-ink [overflow-wrap:anywhere]">{title}</h1>
              {titleMeta}
            </div>
            {subtitle && <p className="mt-0.5 text-sm text-ink/60">{subtitle}</p>}
          </div>
        </div>
        {(primaryAction || secondaryActions) && (
          <div className="flex flex-wrap items-center gap-2">
            {secondaryActions}
            {primaryAction}
          </div>
        )}
      </div>
      <div className="space-y-4">{children}</div>
    </div>
  )
}

/** Two-column detail layout: main content plus a narrower side column (stacks on small screens). */
export function PageLayout({ main, aside }: { main: ReactNode; aside?: ReactNode }) {
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">{main}</div>
      {aside && <div className="min-w-0 space-y-4">{aside}</div>}
    </div>
  )
}
