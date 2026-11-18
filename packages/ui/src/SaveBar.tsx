import type { ReactNode } from 'react'

/** Sticks to the bottom of the viewport while a form has changes, keeping Save in reach on long pages. */
export function SaveBar({ message = 'Unsaved changes', children }: { message?: ReactNode; children: ReactNode }) {
  return (
    <div className="sticky bottom-[var(--shell-bottom,0px)] z-20 -mx-4 mt-6 border-t border-line bg-surface/95 px-4 py-3 shadow-pop backdrop-blur sm:-mx-6 sm:px-6">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium text-ink/70">{message}</p>
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      </div>
    </div>
  )
}

/**
 * Form Save/Cancel: pinned above the bottom tab bar on phones (buttons full width), inline at the end of the form on wide screens.
 * The shell sets --shell-bottom to the tab bar height, so the bar never hides under it.
 */
export function StickyActionBar({ children, note, className = '' }: { children: ReactNode; note?: ReactNode; /** E.g. a grid span when the bar sits in a grid form. */ className?: string }) {
  return (
    <div className={`sticky bottom-[var(--shell-bottom,0px)] z-20 -mx-4 mt-6 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur max-sm:shadow-pop sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:px-0 sm:py-0 sm:backdrop-blur-none ${className}`}>
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
        {note && <p className="text-[13px] text-muted max-sm:w-full sm:mr-auto">{note}</p>}
        <div className="flex items-center gap-2 max-sm:w-full max-sm:[&>*]:flex-1">{children}</div>
      </div>
    </div>
  )
}
