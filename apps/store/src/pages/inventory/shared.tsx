import { useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { Badge, type BadgeTone, Button, controlClass } from '@boon/ui'
import { ApiError } from '../../lib/api.ts'
import {
  fetchLocations,
  locationsQueryKey,
  searchVariants,
  type TransferStatus,
  type VariantRef,
} from '../../lib/inventory.ts'

export const fieldClass = controlClass

/* Dialog and Pagination moved to @boon/ui; re-exported so pages keep importing them from here. */
export { Dialog, Pagination } from '@boon/ui'

export const errorMessage = (err: unknown, fallback = 'Something went wrong. Try again.') =>
  err instanceof ApiError ? err.message : fallback

export const useLocations = () => useQuery({ queryKey: locationsQueryKey, queryFn: fetchLocations, staleTime: 60_000 })

/** Applies URL search-param changes; any change other than page sends the list back to page 1. */
export function nextParams(params: URLSearchParams, changes: Record<string, string | undefined>) {
  const next = new URLSearchParams(params)
  for (const [key, value] of Object.entries(changes)) {
    if (value) next.set(key, value)
    else next.delete(key)
  }
  if (!('page' in changes)) next.delete('page')
  return next
}

const statusTones: Record<TransferStatus, BadgeTone> = {
  DRAFT: 'neutral',
  SENT: 'info',
  RECEIVED: 'success',
  CANCELLED: 'critical',
}
const statusLabels: Record<TransferStatus, string> = {
  DRAFT: 'Draft',
  SENT: 'In transit',
  RECEIVED: 'Received',
  CANCELLED: 'Cancelled',
}

export const TransferStatusBadge = ({ status }: { status: TransferStatus }) => (
  <Badge tone={statusTones[status]}>{statusLabels[status]}</Badge>
)

export const variantName = (v: VariantRef) => `${v.product.name} · ${v.label}`

/** Search box that finds variants by SKU, label or product name and reports the one picked. */
export function VariantPicker({ label, onPick, exclude = [] }: {
  label: string
  onPick: (variant: VariantRef) => void
  exclude?: number[]
}) {
  const inputId = useId()
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const results = useQuery({
    queryKey: ['admin', 'inventory', 'variants', q],
    queryFn: () => searchVariants(q),
    enabled: q.length > 0,
  })
  const options = (results.data ?? []).filter((v) => !exclude.includes(v.id))

  return (
    <div>
      {/* A div, not a form: the picker sits inside other forms (the transfer draft). */}
      <div role="search" className="flex gap-2">
        <label htmlFor={inputId} className="sr-only">{label}</label>
        <input
          id={inputId}
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            setQ(text.trim())
          }}
          placeholder="SKU or product name"
          className={`${fieldClass} flex-1`}
        />
        <Button onClick={() => setQ(text.trim())}>Find</Button>
      </div>
      {q && (
        <div className="mt-2" aria-live="polite">
          {results.isPending ? (
            <p className="text-sm text-ink/60">Searching…</p>
          ) : results.isError ? (
            <p role="alert" className="text-sm text-critical">Search failed. Try again.</p>
          ) : options.length === 0 ? (
            <p className="text-sm text-ink/60">No variants match “{q}”.</p>
          ) : (
            <ul className="max-h-60 divide-y divide-ink/5 overflow-y-auto rounded-lg border border-line">
              {options.map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onPick(v)
                      // Clear the search so the picked item doesn't leave a stale "No variants match" behind.
                      setQ('')
                      setText('')
                    }}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-mist focus-visible:bg-mist"
                  >
                    <span>{variantName(v)}</span>
                    <span className="font-mono text-xs text-ink/60">{v.sku}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
