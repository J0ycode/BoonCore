import type { ReactNode } from 'react'

/** Sticks to the bottom of the viewport while a form has changes, keeping Save in reach on long pages. */
export function SaveBar({ message = 'Unsaved changes', children }: { message?: ReactNode; children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-20 -mx-4 mt-6 border-t border-line bg-white/95 px-4 py-3 shadow-pop backdrop-blur sm:-mx-6 sm:px-6">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium text-ink/70">{message}</p>
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      </div>
    </div>
  )
}
