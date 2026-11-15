import type { ReactNode } from 'react'

/** Shared title band for content and account pages. `narrow` aligns it with a max-w-3xl body column. */
export function PageHeader({
  title,
  eyebrow,
  subtitle,
  actions,
  narrow = false,
}: {
  title: ReactNode
  eyebrow?: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  narrow?: boolean
}) {
  return (
    <header className="page-header">
      <div className="page-header-inner">
        <div className={`flex flex-wrap items-end justify-between gap-4 ${narrow ? 'mx-auto max-w-3xl' : ''}`}>
          <div className="min-w-0">
            {eyebrow && <p className="eyebrow mb-2">{eyebrow}</p>}
            <h1 className="type-h1">{title}</h1>
            {subtitle && <p className="mt-2 max-w-prose text-muted">{subtitle}</p>}
          </div>
          {actions}
        </div>
      </div>
    </header>
  )
}
