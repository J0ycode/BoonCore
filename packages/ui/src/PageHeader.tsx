import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { buttonClass } from './Button.tsx'
import { Icon } from './Icon.tsx'
import { OverflowMenu, type MenuAction } from './Menu.tsx'
import { breakpoints, useIsBelow } from './viewport.ts'

type PageHeaderProps = {
  title: ReactNode
  subtitle?: ReactNode
  /** Back arrow to the parent list, e.g. "/orders". */
  backTo?: string
  backLabel?: string
  /** Badges beside the title, e.g. an order status. */
  titleMeta?: ReactNode
  /** The one main action; always visible (full width under the title on phones). */
  primaryAction?: ReactNode
  /** Secondary actions: buttons on wide screens, folded into a "⋯" menu on phones. */
  actions?: MenuAction[]
  /** Controls that must stay visible as they are, e.g. a date picker. */
  secondaryActions?: ReactNode
  /** Tabs or a segmented control under the title row. */
  tabs?: ReactNode
}

/** Title row for every page: title, subtitle, actions and optional tabs. */
export function PageHeader({ title, subtitle, backTo, backLabel = 'Back', titleMeta, primaryAction, actions = [], secondaryActions, tabs }: PageHeaderProps) {
  const phone = useIsBelow(breakpoints.cards)
  const secondary = phone ? (
    <OverflowMenu actions={actions} />
  ) : (
    actions.map((a) =>
      a.href ? (
        <a key={a.label} href={a.href} download={a.download || undefined} className={buttonClass(a.critical ? 'critical' : 'secondary')}>
          {a.icon && <Icon name={a.icon} className="size-4" />}
          {a.label}
        </a>
      ) : a.to ? (
        <Link key={a.label} to={a.to} className={buttonClass(a.critical ? 'critical' : 'secondary')}>
          {a.icon && <Icon name={a.icon} className="size-4" />}
          {a.label}
        </Link>
      ) : (
        <button key={a.label} type="button" disabled={a.disabled} onClick={a.onSelect} className={buttonClass(a.critical ? 'critical' : 'secondary')}>
          {a.icon && <Icon name={a.icon} className="size-4" />}
          {a.label}
        </button>
      ),
    )
  )
  return (
    <header className="mb-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          {backTo && (
            <Link
              to={backTo}
              className="-ml-1 inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink/70 shadow-card hover:bg-mist hover:text-ink sm:size-8"
              aria-label={backLabel}
              title={backLabel}
            >
              <Icon name="back" className="size-4" />
            </Link>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-title font-semibold text-ink [overflow-wrap:anywhere]">{title}</h1>
              {titleMeta}
            </div>
            {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
          </div>
        </div>
        {(primaryAction || secondaryActions || actions.length > 0) && (
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {secondaryActions}
            {phone ? (
              <>
                {primaryAction && <div className="min-w-0 flex-1 [&>*]:w-full">{primaryAction}</div>}
                {secondary}
              </>
            ) : (
              <>
                {secondary}
                {primaryAction}
              </>
            )}
          </div>
        )}
      </div>
      {tabs && <div className="mt-4">{tabs}</div>}
    </header>
  )
}

/** Card with a header row (title, subtitle, actions); an alias that reads better for page sections. */
export { Card as Section } from './Card.tsx'
