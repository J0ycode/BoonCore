import type { ReactNode } from 'react'
import type { MenuAction } from './Menu.tsx'
import { PageHeader } from './PageHeader.tsx'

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
  /** Secondary actions that fold into a "⋯" menu on phones. */
  actions?: MenuAction[]
  /** Tabs or a segmented control under the title. */
  tabs?: ReactNode
  /** Narrow pages are for forms and detail views. */
  narrow?: boolean
  children: ReactNode
}

export function Page({ title, subtitle, backTo, backLabel, titleMeta, primaryAction, secondaryActions, actions, tabs, narrow, children }: PageProps) {
  return (
    <div className={`mx-auto w-full min-w-0 ${narrow ? 'max-w-4xl' : 'max-w-6xl'}`}>
      <PageHeader title={title} subtitle={subtitle} backTo={backTo} backLabel={backLabel} titleMeta={titleMeta} primaryAction={primaryAction} secondaryActions={secondaryActions} actions={actions} tabs={tabs} />
      <div className="space-y-stack">{children}</div>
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
