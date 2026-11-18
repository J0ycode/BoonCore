import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Link } from 'react-router'
import { Icon, type IconName } from './Icon.tsx'

export type MenuAction = {
  label: string
  icon?: IconName
  /** A link (navigates) or a command (runs onSelect); one of the two. */
  to?: string
  /** A plain link outside the router, e.g. a CSV download. */
  href?: string
  download?: boolean
  onSelect?: () => void
  disabled?: boolean
  critical?: boolean
}

/** Closes a popover on an outside pointer or Escape, returning focus to its button. */
export function useDismiss(open: boolean, close: () => void, rootRef: RefObject<HTMLElement | null>, buttonRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close()
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, close, rootRef, buttonRef])
}

/** A "⋯" button that opens a short list of actions; used for page actions on phones and row actions. */
export function OverflowMenu({ actions, label = 'More actions', icon = 'more', align = 'right', trigger }: {
  actions: MenuAction[]
  label?: string
  icon?: IconName
  align?: 'left' | 'right'
  /** Replaces the icon-only trigger content, e.g. a text label. */
  trigger?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const close = useCallback(() => setOpen(false), [])
  useDismiss(open, close, rootRef, buttonRef)
  if (actions.length === 0) return null
  const itemClass = (a: MenuAction) =>
    `flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 text-left text-sm hover:bg-mist aria-disabled:pointer-events-none aria-disabled:opacity-50 disabled:opacity-50 sm:min-h-9 ${a.critical ? 'text-critical' : 'text-ink'}`
  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={trigger ? undefined : label}
        title={trigger ? undefined : label}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2 text-sm font-medium text-ink shadow-card hover:bg-mist sm:min-h-9 sm:min-w-9"
      >
        {trigger ?? <Icon name={icon} className="size-5" />}
      </button>
      <ul id={menuId} hidden={!open} className={`absolute z-40 mt-1.5 w-56 rounded-xl border border-line bg-surface p-1.5 shadow-pop ${align === 'right' ? 'right-0' : 'left-0'}`}>
        {actions.map((a) => (
          <li key={a.label}>
            {a.href ? (
              <a href={a.href} download={a.download || undefined} className={itemClass(a)} onClick={close}>
                {a.icon && <Icon name={a.icon} className="size-4 text-ink/60" />}
                {a.label}
              </a>
            ) : a.to ? (
              <Link to={a.to} className={itemClass(a)} aria-disabled={a.disabled || undefined} onClick={close}>
                {a.icon && <Icon name={a.icon} className="size-4 text-ink/60" />}
                {a.label}
              </Link>
            ) : (
              <button
                type="button"
                className={itemClass(a)}
                disabled={a.disabled}
                onClick={() => {
                  close()
                  a.onSelect?.()
                }}
              >
                {a.icon && <Icon name={a.icon} className="size-4 text-ink/60" />}
                {a.label}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
