import type { ReactNode } from 'react'
import { Button } from './Button.tsx'
import { Skeleton } from './States.tsx'

/**
 * Horizontal scroll container for a table inside a flush Card, so wide tables never scroll the page.
 * With maxHeight the header row sticks while the body scrolls.
 */
export function TableScroll({ children, maxHeight, label }: { children: ReactNode; maxHeight?: string; label?: string }) {
  return (
    <div
      className={`overflow-x-auto ${maxHeight ? 'ui-table-scroll overflow-y-auto' : ''}`}
      style={maxHeight ? { maxHeight } : undefined}
      role={label ? 'region' : undefined}
      aria-label={label}
      tabIndex={label ? 0 : undefined}
    >
      {children}
    </div>
  )
}

/** Placeholder rows for a table body while its data loads. */
export function SkeletonRows({ columns, rows = 5 }: { columns: number; rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, row) => (
        <tr key={row} aria-hidden="true">
          {Array.from({ length: columns }, (_, col) => (
            <td key={col} className="px-4 py-3">
              <Skeleton className={`h-3.5 ${col === 0 ? 'w-3/4' : 'w-1/2'}`} />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

/** Single full-width row for an empty table body. */
export function TableEmptyRow({ columns, children }: { columns: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={columns} className="px-4 py-10 text-center text-sm text-ink/60">
        {children}
      </td>
    </tr>
  )
}

export function Pagination({ page, total, pageSize, noun, onPage }: {
  page: number
  total: number
  pageSize: number
  noun: string
  onPage: (page: number) => void
}) {
  const lastPage = Math.max(1, Math.ceil(total / pageSize))
  if (total <= pageSize) return null
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-[13px]">
      <span className="text-ink/60 tabular-nums">Page {page} of {lastPage} · {total} {noun}</span>
      <div className="flex gap-2">
        <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <Button size="sm" disabled={page >= lastPage} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </nav>
  )
}
