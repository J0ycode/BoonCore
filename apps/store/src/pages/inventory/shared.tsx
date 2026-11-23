import { useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { Badge, type BadgeTone, controlClass, useDebounced } from '@boon/ui'
import { ApiError } from '../../lib/api.ts'
import {
  fetchLocations,
  locationsQueryKey,
  searchVariants,
  type TransferStatus,
  type StockedVariant,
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

/** Characters typed before the picker searches (one letter matches most of the catalogue). */
const MIN_SEARCH = 2

export const variantName = (v: VariantRef) => `${v.product.name} · ${v.label}`

/** Search box that lists matching variants (SKU, label or product name) as you type; picking one closes the list. */
export function VariantPicker({ label, onPick, exclude = [], locationId }: {
  label: string
  onPick: (variant: StockedVariant) => void
  exclude?: number[]
  /** Shows each result's stock at this location. */
  locationId?: number
}) {
  const inputId = useId()
  const listId = useId()
  const [text, setText] = useState('')
  const typed = text.trim()
  const q = useDebounced(typed, 250)
  const results = useQuery({
    queryKey: ['admin', 'inventory', 'variants', q, locationId],
    queryFn: () => searchVariants(q, locationId),
    enabled: q.length >= MIN_SEARCH,
  })
  const options = (results.data ?? []).filter((v) => !exclude.includes(v.id))
  // The list shows only while the box holds a search; picking clears the box, which closes it.
  const showing = typed.length >= MIN_SEARCH
  const settled = q === typed
  const pick = (v: StockedVariant) => {
    onPick(v)
    setText('')
  }

  return (
    <div>
      {/* A div, not a form: the picker sits inside other forms (the transfer draft). */}
      <div role="search">
        <label htmlFor={inputId} className="sr-only">{label}</label>
        <input
          id={inputId}
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setText('')
            if (e.key !== 'Enter') return
            e.preventDefault()
            // Enter takes the top match once the list is up to date (a scanned SKU lands first).
            if (settled && options[0]) pick(options[0])
          }}
          placeholder="Type a SKU or product name"
          autoComplete="off"
          aria-controls={showing ? listId : undefined}
          className={`${fieldClass} w-full`}
        />
      </div>
      {showing && (
        <div className="mt-2" aria-live="polite" id={listId}>
          {!settled || results.isPending ? (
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
                    onClick={() => pick(v)}
                    className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-mist focus-visible:bg-mist"
                  >
                    <span>{variantName(v)}</span>
                    <span className="shrink-0 text-right font-mono text-xs text-ink/60">
                      {v.sku}
                      {v.available !== undefined && <span className="block font-sans">{v.available} in stock</span>}
                    </span>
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
