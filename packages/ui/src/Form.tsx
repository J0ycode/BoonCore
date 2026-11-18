import { cloneElement, useId, type InputHTMLAttributes, type ReactElement, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'

/** Base look for text inputs, selects and textareas (focus and invalid states come from styles.css). */
export const controlClass = 'rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-base text-ink sm:text-sm'

type ControlProps = { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean | 'true' | 'false' }

type FieldProps = {
  label: ReactNode
  /** One input, select or textarea; Field wires up id, aria-describedby and aria-invalid. */
  children: ReactElement<ControlProps>
  help?: ReactNode
  error?: ReactNode
  /** Visually hides the label but keeps it for screen readers. */
  labelHidden?: boolean
  className?: string
}

export function Field({ label, children, help, error, labelHidden, className = '' }: FieldProps) {
  const autoId = useId()
  const id = children.props.id ?? autoId
  const helpId = help ? `${id}-help` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [children.props['aria-describedby'], helpId, errorId].filter(Boolean).join(' ') || undefined
  const control = cloneElement(children, {
    id,
    'aria-describedby': describedBy,
    'aria-invalid': error ? true : children.props['aria-invalid'],
  })
  return (
    <div className={`grid gap-1 ${className}`}>
      <label htmlFor={id} className={labelHidden ? 'sr-only' : 'text-sm font-medium text-ink'}>
        {label}
      </label>
      {control}
      {help && <p id={helpId} className="text-xs text-ink/60">{help}</p>}
      {error && <p id={errorId} className="text-xs font-medium text-critical">{error}</p>}
    </div>
  )
}

export function Input({ className = '', ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${controlClass} w-full ${className}`} {...rest} />
}

export function Select({ className = '', ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`${controlClass} w-full ${className}`} {...rest} />
}

export function Textarea({ className = '', ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${controlClass} w-full ${className}`} {...rest} />
}

export function Checkbox({ label, help, className = '', ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: ReactNode; help?: ReactNode }) {
  const helpId = useId()
  return (
    <label className={`flex items-start gap-2.5 text-sm ${className}`}>
      <input type="checkbox" className="mt-0.5" aria-describedby={help ? helpId : undefined} {...rest} />
      <span>
        <span className="font-medium">{label}</span>
        {help && <span id={helpId} className="block text-xs text-ink/60">{help}</span>}
      </span>
    </label>
  )
}

/** Lays out related fields side by side on wide screens, stacked on small ones. */
export function FieldGroup({ children, columns = 2 }: { children: ReactNode; columns?: 2 | 3 }) {
  return <div className={`grid gap-4 ${columns === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>{children}</div>
}
