import type { ReactNode } from 'react'

export type TabItem<T extends string> = { id: T; label: ReactNode; count?: number }

/** Filter tabs over one list (toggle buttons, not ARIA tabs, since they filter rather than switch panels). */
export function Tabs<T extends string>({ items, value, onChange, label }: {
  items: TabItem<T>[]
  value: T
  onChange: (id: T) => void
  label: string
}) {
  return (
    <div role="group" aria-label={label} className="-mb-px flex gap-1 overflow-x-auto border-b border-line px-2">
      {items.map((item) => {
        const active = item.id === value
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(item.id)}
            className={`relative min-h-10 shrink-0 rounded-t-md px-3 text-[13px] whitespace-nowrap transition-colors ${active ? 'font-semibold text-ink after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-night' : 'text-ink/65 hover:bg-mist hover:text-ink'}`}
          >
            {item.label}
            {item.count !== undefined && <span className="ml-1.5 text-ink/60 tabular-nums">{item.count}</span>}
          </button>
        )
      })}
    </div>
  )
}
