import { useEffect, useId, useRef, type ReactNode } from 'react'

/** Modal built on the native <dialog>, which traps focus, closes on Escape and returns focus to the opener. */
export function Dialog({ open, title, onClose, children, size = 'md' }: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  size?: 'md' | 'lg'
}) {
  const ref = useRef<HTMLDialogElement>(null)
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
      aria-labelledby={titleId}
      onClose={onClose}
      className={`m-auto w-[calc(100%-2rem)] rounded-xl border border-line bg-white p-0 text-ink shadow-pop backdrop:bg-ink/45 open:animate-fade-in ${size === 'lg' ? 'max-w-2xl' : 'max-w-md'}`}
    >
      {open && (
        <div>
          <h2 id={titleId} className="border-b border-line px-5 py-3.5 text-base font-semibold">{title}</h2>
          <div className="px-5 py-4">{children}</div>
        </div>
      )}
    </dialog>
  )
}
