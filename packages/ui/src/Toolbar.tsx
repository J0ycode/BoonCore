import { useId, useState, type ReactNode } from 'react'
import { Button } from './Button.tsx'
import { Sheet } from './Dialog.tsx'
import { Icon } from './Icon.tsx'
import { breakpoints, useIsBelow } from './viewport.ts'

type ToolbarProps = {
  /** Search box value; omit both to hide the search. */
  search?: string
  onSearch?: (value: string) => void
  searchLabel?: string
  searchPlaceholder?: string
  /** Filter controls (selects, checkboxes). Inline on wide screens, in a bottom sheet on phones. */
  filters?: ReactNode
  /** How many filters differ from their defaults; shown on the phone "Filters" button. */
  activeFilters?: number
  onClearFilters?: () => void
  /** Right-aligned extras, e.g. an export button. */
  actions?: ReactNode
}

/** Search plus filters above a list. Filters apply as they change; the sheet's Done just closes it. */
export function Toolbar({ search, onSearch, searchLabel = 'Search', searchPlaceholder = 'Search…', filters, activeFilters = 0, onClearFilters, actions }: ToolbarProps) {
  const phone = useIsBelow(breakpoints.cards)
  const [sheetOpen, setSheetOpen] = useState(false)
  const searchId = useId()
  const searchBox = onSearch && (
    <div className="relative min-w-48 flex-1 basis-64 sm:max-w-md">
      <label htmlFor={searchId} className="sr-only">{searchLabel}</label>
      <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink/45" />
      <input
        id={searchId}
        type="search"
        value={search ?? ''}
        onChange={(e) => onSearch(e.target.value)}
        placeholder={searchPlaceholder}
        className="w-full rounded-lg border py-2 pr-3 pl-9 text-base"
      />
    </div>
  )
  const filterLabel = activeFilters > 0 ? `Filters, ${activeFilters} applied` : 'Filters'
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" role="search">
      {searchBox}
      {filters && phone && (
        <>
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            aria-label={filterLabel}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-sm font-medium shadow-card hover:bg-mist"
          >
            <Icon name="filter" className="size-4" />
            Filters
            {activeFilters > 0 && (
              <span data-testid="filter-count" aria-hidden="true" className="inline-flex min-w-5 items-center justify-center rounded-full bg-night px-1.5 text-xs leading-5 font-semibold text-on-night tabular-nums">
                {activeFilters}
              </span>
            )}
          </button>
          <Sheet
            open={sheetOpen}
            title="Filters"
            onClose={() => setSheetOpen(false)}
            footer={
              <>
                {onClearFilters && (
                  <Button variant="plain" disabled={activeFilters === 0} onClick={onClearFilters}>
                    Clear all
                  </Button>
                )}
                <Button variant="primary" onClick={() => setSheetOpen(false)}>
                  Done
                </Button>
              </>
            }
          >
            <div className="grid gap-4 [&_select]:w-full">{filters}</div>
          </Sheet>
        </>
      )}
      {filters && !phone && (
        <div className="flex flex-wrap items-center gap-2">
          {filters}
          {onClearFilters && activeFilters > 0 && (
            <Button variant="plain" size="sm" onClick={onClearFilters}>
              Clear filters
            </Button>
          )}
        </div>
      )}
      {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
    </div>
  )
}
