import type { Key, ReactNode } from 'react'
import { Link } from 'react-router'
import { Icon } from './Icon.tsx'
import { ErrorState, Skeleton } from './States.tsx'
import { TableScroll } from './Table.tsx'
import { breakpoints, useIsBelow } from './viewport.ts'

export type Column<T> = {
  id: string
  header: ReactNode
  cell: (row: T) => ReactNode
  /** Money and counts: right-aligned with tabular figures. */
  numeric?: boolean
  className?: string
}

export type CardLayout<T> = {
  /** Bold first line, e.g. the order number or product name. */
  primary: (row: T) => ReactNode
  /** Muted meta line under it, e.g. customer and date. */
  secondary?: (row: T) => ReactNode
  /** Right side: amount and/or status badge. */
  trailing?: (row: T) => ReactNode
}

type ResponsiveTableProps<T> = {
  /** Accessible name of the table/list, e.g. "Orders". */
  label: string
  rows: T[] | undefined
  rowKey: (row: T) => Key
  columns: Column<T>[]
  /** How each row reads as a stacked card below 640px; no table scrolls sideways on a phone. */
  card: CardLayout<T>
  /** Makes the whole row/card a link. */
  rowHref?: (row: T) => string
  /** Buttons for a row (e.g. delete): a last column on desktop, beside the card on phones (never inside the link). */
  rowActions?: (row: T) => ReactNode
  /** Accessible header for the actions column. */
  rowActionsLabel?: string
  loading?: boolean
  error?: boolean
  onRetry?: () => void
  /** Shown when rows is an empty array. */
  empty?: ReactNode
  skeletonRows?: number
  /** Caps the height so the header row sticks while the body scrolls. */
  maxHeight?: string
  /** Fades the rows while a new page or filter loads over the previous data. */
  stale?: boolean
}

/** Desktop data table (sticky header, numeric columns right-aligned, row hover) that becomes a card list on phones. */
export function ResponsiveTable<T>({ label, rows, rowKey, columns, card, rowHref, rowActions, rowActionsLabel = 'Actions', loading, error, onRetry, empty, skeletonRows = 5, maxHeight, stale }: ResponsiveTableProps<T>) {
  const cards = useIsBelow(breakpoints.cards)
  if (error && !rows) return <ErrorState onRetry={onRetry} />
  if (cards) return <DataList label={label} rows={rows} rowKey={rowKey} card={card} rowHref={rowHref} rowActions={rowActions} loading={loading} empty={empty} skeletonRows={skeletonRows} stale={stale} />
  const align = (c: Column<T>) => (c.numeric ? 'text-right tabular-nums' : 'text-left')
  return (
    <TableScroll label={label} maxHeight={maxHeight}>
      <table className={`w-full text-[13px] transition-opacity ${stale ? 'opacity-60' : ''}`} aria-busy={loading || stale || undefined}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.id} scope="col" className={`px-4 py-2.5 font-semibold whitespace-nowrap ${align(c)} ${c.className ?? ''}`}>
                {c.header}
              </th>
            ))}
            {rowActions && (
              <th scope="col" className="w-12 px-2 py-2.5">
                <span className="sr-only">{rowActionsLabel}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {loading && !rows
            ? Array.from({ length: skeletonRows }, (_, r) => (
                <tr key={r} aria-hidden="true">
                  {columns.map((c, i) => (
                    <td key={c.id} className="px-4 py-3">
                      <Skeleton className={`h-3.5 ${i === 0 ? 'w-3/4' : 'w-1/2'} ${c.numeric ? 'ml-auto' : ''}`} />
                    </td>
                  ))}
                </tr>
              ))
            : rows?.length === 0
              ? (
                  <tr>
                    <td colSpan={columns.length + (rowActions ? 1 : 0)} className="px-4 py-10 text-center text-sm text-muted">{empty ?? 'Nothing here yet.'}</td>
                  </tr>
                )
              : rows?.map((row) => (
                  <tr key={rowKey(row)} className={rowHref ? 'relative' : undefined}>
                    {columns.map((c, i) => (
                      <td key={c.id} className={`px-4 py-2.5 align-middle ${align(c)} ${c.className ?? ''}`}>
                        {i === 0 && rowHref ? (
                          <Link to={rowHref(row)} className="font-medium text-ink after:absolute after:inset-0 hover:underline focus-visible:after:outline-2 focus-visible:after:outline-focus">
                            {c.cell(row)}
                          </Link>
                        ) : (
                          c.cell(row)
                        )}
                      </td>
                    ))}
                    {rowActions && <td className="relative z-[1] px-2 py-1 text-right">{rowActions(row)}</td>}
                  </tr>
                ))}
        </tbody>
      </table>
    </TableScroll>
  )
}

/** The phone form of a table: one tappable card per row (primary line, meta, trailing amount/status). */
export function DataList<T>({ label, rows, rowKey, card, rowHref, rowActions, loading, empty, skeletonRows = 5, stale }: Omit<ResponsiveTableProps<T>, 'columns' | 'error' | 'onRetry' | 'maxHeight' | 'rowActionsLabel'>) {
  if (loading && !rows) {
    return (
      <ul aria-label={label} aria-busy="true" className="divide-y divide-line">
        {Array.from({ length: skeletonRows }, (_, i) => (
          <li key={i} aria-hidden="true" className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-3.5 w-2/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
            <Skeleton className="h-3.5 w-14" />
          </li>
        ))}
      </ul>
    )
  }
  if (rows?.length === 0) return <p className="px-4 py-10 text-center text-sm text-muted">{empty ?? 'Nothing here yet.'}</p>
  return (
    <ul aria-label={label} data-layout="cards" className={`divide-y divide-line transition-opacity ${stale ? 'opacity-60' : ''}`}>
      {rows?.map((row) => {
        const body = (
          <>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-ink">{card.primary(row)}</div>
              {card.secondary && <div className="mt-0.5 text-[13px] text-muted [overflow-wrap:anywhere]">{card.secondary(row)}</div>}
            </div>
            {card.trailing && <div className="flex shrink-0 flex-col items-end gap-1 text-right text-sm tabular-nums">{card.trailing(row)}</div>}
            {rowHref && <Icon name="chevronRight" className="size-4 shrink-0 text-ink/40" />}
          </>
        )
        return (
          <li key={rowKey(row)} className="flex items-center">
            {rowHref ? (
              <Link to={rowHref(row)} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 py-3 active:bg-mist">
                {body}
              </Link>
            ) : (
              <div className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 py-3">{body}</div>
            )}
            {rowActions && <div className="shrink-0 pr-2">{rowActions(row)}</div>}
          </li>
        )
      })}
    </ul>
  )
}
