import type { ReactNode } from 'react'

type CardProps = {
  title?: ReactNode
  subtitle?: ReactNode
  /** Buttons or links shown at the right of the card header. */
  actions?: ReactNode
  /** Removes the body padding, e.g. for a full-bleed table. */
  flush?: boolean
  className?: string
  children: ReactNode
}

export function Card({ title, subtitle, actions, flush, className = '', children }: CardProps) {
  const hasHeader = Boolean(title || actions)
  return (
    <section className={`ui-card min-w-0 rounded-xl border border-line bg-surface shadow-card ${className}`}>
      {hasHeader && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 pt-4 pb-3">
          <div className="min-w-0">
            {title && <h2 className="text-[15px] font-semibold text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-[13px] text-ink/60">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={flush ? `overflow-hidden rounded-b-xl ${hasHeader ? 'border-t border-line' : 'rounded-t-xl'}` : hasHeader ? 'px-4 pb-4' : 'p-4'}>{children}</div>
    </section>
  )
}

/** A divided block inside a Card, e.g. a summary row under a form. */
export function CardSection({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <div className="border-t border-line px-4 py-4 first:border-t-0">
      {title && <h3 className="mb-2 text-xs font-semibold tracking-wide text-ink/70 uppercase">{title}</h3>}
      {children}
    </div>
  )
}
