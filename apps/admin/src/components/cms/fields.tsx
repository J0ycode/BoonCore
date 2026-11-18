import { useId, useState, type ReactNode } from 'react'
import { uploadCmsImage } from '../../lib/cms.ts'
import { Thumb } from '../Thumb.tsx'
import { Markdown } from '../../lib/markdown.tsx'
import { Button, controlClass } from '@boon/ui'

export const fieldClass = `${controlClass} mt-1 w-full py-2 font-normal`

export function TextField({
  label,
  value,
  onChange,
  hint,
  required,
  maxLength,
  placeholder,
  type = 'text',
}: {
  label: string
  value: string
  onChange: (v: string) => void
  hint?: ReactNode
  required?: boolean
  maxLength?: number
  placeholder?: string
  type?: 'text' | 'datetime-local' | 'number'
}) {
  const hintId = useId()
  return (
    <label className="block text-sm font-medium">
      {label}
      <input
        type={type}
        required={required}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-describedby={hint ? hintId : undefined}
        className={fieldClass}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint && (
        <span id={hintId} className="mt-1 block text-xs font-normal text-ink/60">
          {hint}
        </span>
      )}
    </label>
  )
}

export function CheckboxField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}

/** Uploads on pick and shows a preview; the parent only ever holds the returned /uploads URL. */
export function ImageField({
  label,
  value,
  onChange,
  hint,
  required,
}: {
  label: string
  value: string | null
  onChange: (url: string | null) => void
  hint?: string
  required?: boolean
}) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const pick = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      onChange(await uploadCmsImage(file))
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Upload failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="text-sm">
      <label htmlFor={id} className="block font-medium">
        {label}
        {required && <span className="sr-only"> (required)</span>}
      </label>
      {hint && <p className="mt-0.5 text-xs text-ink/60">{hint}</p>}
      <div className="mt-2 flex items-start gap-3">
        <div className="grid h-24 w-40 shrink-0 place-items-center overflow-hidden rounded-lg bg-mist ring-1 ring-line">
          {value ? <Thumb url={value} alt={`${label} preview`} className="size-full object-cover" /> : <span className="text-xs text-ink/50">No image</span>}
        </div>
        <div className="space-y-2">
          <input
            id={id}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={busy}
            onChange={(e) => {
              void pick(e.target.files?.[0])
              e.target.value = ''
            }}
            className="block w-full text-xs file:mr-2 file:rounded-lg file:border file:border-line-strong file:bg-surface file:px-3 file:py-1.5"
          />
          {busy && <p role="status" className="text-xs text-ink/60">Uploading…</p>}
          {error && <p role="alert" className="text-xs text-critical">{error}</p>}
          {value && !required && (
            <Button variant="plain" onClick={() => onChange(null)}>
              Remove image
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

/** Markdown textarea with a side-by-side preview rendered by the same safe parser the shop uses. */
export function MarkdownField({ label, value, onChange, rows = 14 }: { label: string; value: string; onChange: (v: string) => void; rows?: number }) {
  const hintId = useId()
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <label className="block text-sm font-medium">
        {label}
        <span id={hintId} className="mt-0.5 block text-xs font-normal text-ink/60">
          Markdown: # Heading, **bold**, *italic*, - list, 1. list, &gt; quote, [link](/path). HTML is removed.
        </span>
        <textarea
          rows={rows}
          aria-describedby={hintId}
          className={`${fieldClass} font-mono`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <section aria-label="Preview" className="rounded-lg bg-mist/50 p-4 ring-1 ring-line">
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-ink/50">Preview</p>
        {value.trim() ? <Markdown source={value} className="text-sm" /> : <p className="text-sm text-ink/50">Nothing to preview yet.</p>}
      </section>
    </div>
  )
}

/** Up/down buttons for reordering a row. */
export function MoveButtons({ label, index, count, onMove, disabled }: { label: string; index: number; count: number; onMove: (step: -1 | 1) => void; disabled?: boolean }) {
  return (
    <span className="inline-flex gap-1">
      <Button variant="secondary" aria-label={`Move ${label} up`} disabled={disabled || index === 0} onClick={() => onMove(-1)}>
        ↑
      </Button>
      <Button variant="secondary" aria-label={`Move ${label} down`} disabled={disabled || index === count - 1} onClick={() => onMove(1)}>
        ↓
      </Button>
    </span>
  )
}
