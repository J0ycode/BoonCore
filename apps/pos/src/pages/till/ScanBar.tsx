import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react'
import { CameraScanButton, Icon, Spinner } from '@boon/ui'
import { formatPaise } from '../../lib/format.ts'
import { errorMessage } from '../../lib/forms.ts'
import { searchProducts, type ProductHit } from '../../lib/pos.ts'

/** Keeps the latest value after it has stopped changing for `ms`, so typing does not fire one search per key. */
function useDebounced<T>(value: T, ms: number) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

/**
 * Scan or search. Enter with an exact SKU/barcode adds it at once (that is what a barcode scanner sends);
 * otherwise the results list opens with this shop's stock. ↑↓ and Enter pick from the list, Esc closes it.
 */
export function ScanBar({
  shopId,
  term,
  onTermChange,
  onAdd,
  inputRef,
  placeholder = 'Scan barcode or type SKU / name   (F2)',
  actionLabel = 'Add',
}: {
  shopId: number
  term: string
  onTermChange: (term: string) => void
  onAdd: (hit: ProductHit) => void
  inputRef: RefObject<HTMLInputElement | null>
  placeholder?: string
  actionLabel?: string
}) {
  const queryClient = useQueryClient()
  const listId = useId()
  const [active, setActive] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const query = useDebounced(term.trim(), 250)
  const searchKey = (q: string) => ['pos', 'search', shopId, q] as const
  const results = useQuery({ queryKey: searchKey(query), queryFn: () => searchProducts(shopId, query), enabled: query.length >= 2, staleTime: 0 })
  const items = term.trim().length >= 2 ? (results.data?.items ?? []) : []
  const open = items.length > 0
  const activeIndex = Math.min(active, Math.max(0, items.length - 1))

  const pick = (hit: ProductHit) => {
    setActive(0)
    setNotice(null)
    onAdd(hit)
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const q = term.trim()
    if (!q) return
    if (open && items[activeIndex] && query === q) {
      pick(items[activeIndex])
      return
    }
    await lookup(q)
  }

  /** Adds the exact barcode/SKU match (USB scan + Enter, or the camera), or explains why nothing was added. */
  const lookup = async (q: string) => {
    try {
      const found = await queryClient.fetchQuery({ queryKey: searchKey(q), queryFn: () => searchProducts(shopId, q) })
      const exact = found.items.find((i) => i.variantId === found.exactVariantId)
      if (exact) pick(exact)
      else if (found.items.length === 0) setNotice(`Nothing matches “${q}”.`)
      else setNotice(null)
    } catch (err) {
      setNotice(errorMessage(err, 'Search failed. Check the connection and try again.'))
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!open) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((activeIndex + step + items.length) % items.length)
    }
  }

  return (
    <div className="relative">
      <form role="search" onSubmit={onSubmit} className="flex items-center gap-2">
        <label htmlFor="scan" className="sr-only">
          Scan barcode or search products
        </label>
        <div className="relative min-w-0 flex-1">
          <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-ink/50" />
          <input
            id="scan"
            ref={inputRef}
            value={term}
            onChange={(e) => {
              onTermChange(e.target.value)
              setActive(0)
              setNotice(null)
            }}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={open ? `${listId}-${activeIndex}` : undefined}
            autoComplete="off"
            autoFocus
            enterKeyHint="go"
            placeholder={placeholder}
            className="h-14 w-full rounded-xl border-2 border-line-strong bg-surface pr-10 pl-11 text-lg max-sm:h-12 max-sm:pr-8 max-sm:pl-10 max-sm:text-base max-sm:placeholder:text-sm focus:border-indigo focus:outline-none"
          />
          {results.isFetching && <Spinner className="absolute top-1/2 right-3 size-5 -translate-y-1/2" />}
        </div>
        <button type="submit" className="h-14 shrink-0 rounded-xl bg-night px-4 font-semibold max-sm:h-12 max-sm:px-3 text-on-night hover:bg-night-hover sm:px-5">
          {actionLabel}
        </button>
        <CameraScanButton
          label="Camera"
          className="h-14 max-sm:h-12 max-sm:px-3"
          onScan={(code) => {
            onTermChange(code)
            void lookup(code)
          }}
        />
      </form>
      <p role="status" aria-live="polite" className="sr-only">
        {open ? `${items.length} results. Use up and down arrows, Enter to add.` : ''}
      </p>
      {notice && (
        <p role="alert" className="mt-1 text-sm text-critical">
          {notice}
        </p>
      )}
      {open && (
        <ul id={listId} role="listbox" aria-label="Search results" className="absolute inset-x-0 top-full z-20 mt-1 max-h-96 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-pop">
          {items.map((hit, i) => (
            <li
              key={hit.variantId}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === activeIndex}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(hit)}
              className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 ${i === activeIndex ? 'bg-indigo-50' : 'hover:bg-mist'}`}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  {hit.productName} <span className="text-ink/60">· {hit.label}</span>
                </span>
                <span className="block font-mono text-xs text-ink/60">
                  {hit.sku}
                  {hit.barcode ? ` · ${hit.barcode}` : ''}
                </span>
              </span>
              <span className="text-right">
                <span className="block font-semibold tabular-nums">{formatPaise(hit.price)}</span>
                {hit.quantity > 0 && <span className="text-xs text-ink/60">{hit.quantity} here</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
