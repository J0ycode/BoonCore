import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Icon } from './Icon.tsx'

type SheetProps = {
  open: boolean
  title: ReactNode
  onClose: () => void
  children: ReactNode
  /** Pinned under the scrolling body, e.g. Apply/Cancel. */
  footer?: ReactNode
  size?: 'md' | 'lg'
  /** False for forms where staff type data: a backdrop tap then does nothing; only the X, Cancel or Esc close it. */
  dismissible?: boolean
}

/**
 * Modal on the native <dialog>: it traps focus, closes on Escape and returns focus to the opener.
 * Below 640px it docks to the bottom as a sheet; wider screens get a centred panel. The page behind
 * stops scrolling while it is open (styles.css locks html for any open [data-scroll-lock] dialog).
 */
export function Sheet({ open, title, onClose, children, footer, size = 'md', dismissible = true }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const pressedBackdrop = useRef(false)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      data-scroll-lock=""
      aria-labelledby={titleId}
      onClose={onClose}
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        // A tap on the backdrop (the dialog element itself, outside the panel) closes it. The press must start there
        // too, so selecting text in a field and releasing outside the panel does not throw the form away.
        if (dismissible && e.target === e.currentTarget && pressedBackdrop.current) onClose()
        pressedBackdrop.current = false
      }}
      className={`m-auto w-[calc(100%-2rem)] max-h-[90dvh] overflow-hidden rounded-card border border-line bg-surface p-0 text-ink shadow-pop backdrop:bg-black/50 open:animate-fade-in max-sm:mx-0 max-sm:mt-auto max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-t-sheet max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 max-sm:open:animate-sheet-in ${size === 'lg' ? 'max-w-2xl' : 'max-w-md'}`}
    >
      {open && (
        <div className="flex max-h-[90dvh] flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line py-1.5 pr-1.5 pl-5">
            <h2 id={titleId} className="min-w-0 text-base font-semibold">{title}</h2>
            <button type="button" onClick={onClose} aria-label="Close" className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-ink/70 hover:bg-mist">
              <Icon name="close" className="size-5" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
          {footer && (
            <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>
          )}
        </div>
      )}
    </dialog>
  )
}

/** Titled modal; a bottom sheet on phones. Kept as the name the apps already use. */
export function Dialog({
  open,
  title,
  onClose,
  children,
  size = 'md',
  dismissible = true,
}: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  size?: 'md' | 'lg'
  dismissible?: boolean
}) {
  return (
    <Sheet open={open} title={title} onClose={onClose} size={size} dismissible={dismissible}>
      {children}
    </Sheet>
  )
}
