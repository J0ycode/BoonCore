import { useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { formatPrice } from '../lib/api.ts'
import { prefetchProduct } from '../lib/prefetch.ts'
import {
  SUGGEST_MIN,
  clearRecentSearches,
  moveActive,
  recentSearches,
  rememberSearch,
  useDebounced,
  useSuggest,
  type Suggestion,
} from '../lib/search.ts'
import { SearchIcon } from './Icons.tsx'

type Option =
  | { kind: 'recent'; key: string; term: string }
  | { kind: 'clear'; key: string }
  | { kind: 'category'; key: string; category: Suggestion['categories'][number] }
  | { kind: 'product'; key: string; product: Suggestion['products'][number] }
  | { kind: 'all'; key: string; term: string }

const searchHref = (term: string) => `/search?q=${encodeURIComponent(term)}`

/** Header search with typeahead (ARIA 1.2 combobox + listbox). Submitting still goes to /search?q=. */
export function SearchBox({ id, className = '' }: { id: string; className?: string }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [recent, setRecent] = useState(recentSearches)
  const listId = useId()

  const term = q.trim()
  const settled = useDebounced(term, 150)
  const typing = term.length >= SUGGEST_MIN
  const suggest = useSuggest(typing ? settled : '')
  const data = typing ? suggest.data : undefined

  const options: Option[] = typing
    ? [
        ...(data?.categories ?? []).map((category): Option => ({ kind: 'category', key: `c-${category.slug}`, category })),
        ...(data?.products ?? []).map((product): Option => ({ kind: 'product', key: `p-${product.id}`, product })),
        { kind: 'all', key: 'all', term },
      ]
    : recent.length
      ? [
          ...recent.map((r): Option => ({ kind: 'recent', key: `r-${r}`, term: r })),
          { kind: 'clear', key: 'clear' },
        ]
      : []
  const expanded = open && options.length > 0
  const optionId = (i: number) => `${listId}-${i}`

  const go = (search: string) => {
    setRecent(rememberSearch(search))
    setOpen(false)
    navigate(searchHref(search))
  }

  const choose = (o: Option) => {
    switch (o.kind) {
      case 'recent':
      case 'all':
        return go(o.term)
      case 'clear':
        clearRecentSearches()
        setRecent([])
        setActive(-1)
        return
      case 'category':
        setRecent(rememberSearch(term))
        setOpen(false)
        return navigate(`/c/${o.category.slug}`)
      case 'product':
        setRecent(rememberSearch(term))
        setOpen(false)
        return navigate(`/p/${o.product.slug}`)
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (expanded && active >= 0 && options[active]) return choose(options[active])
    if (term) go(term)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) {
        setOpen(true)
        setActive(e.key === 'ArrowDown' ? 0 : options.length - 1)
        return
      }
      setActive((a) => moveActive(a, options.length, e.key as 'ArrowDown' | 'ArrowUp'))
    } else if (e.key === 'Escape') {
      if (expanded) {
        e.preventDefault()
        setOpen(false)
        setActive(-1)
      } else if (q) {
        e.preventDefault()
        setQ('')
      }
    }
  }

  const activeOption = expanded && active >= 0 ? options[active] : undefined
  const status = !typing
    ? ''
    : suggest.isError
      ? 'Suggestions are unavailable. Press Enter to search.'
      : data
        ? `${data.products.length} products and ${data.categories.length} categories suggested`
        : 'Searching'

  const renderOption = (o: Option, i: number) => {
    const selected = i === active
    const base = `flex min-h-11 cursor-pointer items-center gap-3 px-4 py-2 text-sm text-ink ${selected ? 'bg-mist' : 'hover:bg-mist/60'}`
    const common = {
      id: optionId(i),
      role: 'option' as const,
      'aria-selected': selected,
      // Keep focus in the input so typing continues and blur does not close the list before the click lands.
      onMouseDown: (e: MouseEvent) => e.preventDefault(),
      onClick: () => choose(o),
      onMouseEnter: () => setActive(i),
    }
    switch (o.kind) {
      case 'recent':
        return (
          <li key={o.key} {...common} className={base}>
            <SearchIcon width={16} height={16} aria-hidden="true" className="shrink-0 text-muted" />
            <span className="truncate">{o.term}</span>
          </li>
        )
      case 'clear':
        return (
          <li key={o.key} {...common} className={`${base} justify-end text-xs font-medium text-muted`}>
            Clear recent searches
          </li>
        )
      case 'category':
        return (
          <li key={o.key} {...common} className={base}>
            <span className="rounded-pill bg-mist px-2 py-0.5 text-xs font-medium text-muted">Category</span>
            <span className="truncate font-medium">{o.category.name}</span>
          </li>
        )
      case 'product':
        return (
          <li
            key={o.key}
            {...common}
            onPointerEnter={() => {
              setActive(i)
              prefetchProduct(qc, o.product.slug)
            }}
            className={base}
          >
            <span className="size-10 shrink-0 overflow-hidden rounded-lg bg-mist">
              {o.product.image && (
                <img src={o.product.image.url} alt="" width={40} height={40} loading="lazy" decoding="async" className="size-full object-cover" />
              )}
            </span>
            <span className="min-w-0 flex-1 truncate">{o.product.name}</span>
            <span className="shrink-0 font-semibold">{formatPrice(o.product.price)}</span>
          </li>
        )
      case 'all':
        return (
          <li key={o.key} {...common} className={`${base} border-t border-line font-medium`}>
            <SearchIcon width={16} height={16} aria-hidden="true" className="shrink-0" />
            <span className="truncate">See all results for “{o.term}”</span>
          </li>
        )
    }
  }

  return (
    <form role="search" onSubmit={submit} className={`relative ${className}`}>
      <label htmlFor={id} className="sr-only">
        Search products
      </label>
      <input
        id={id}
        type="search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={activeOption ? optionId(active) : undefined}
        autoComplete="off"
        enterKeyHint="search"
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
          setActive(-1)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setOpen(false)
          setActive(-1)
        }}
        onKeyDown={onKeyDown}
        placeholder="Search rompers, swaddles, wipes…"
        maxLength={80}
        className="h-11 w-full rounded-pill border-0 bg-white pl-5 pr-12 text-base text-ink placeholder:text-muted focus:outline-2 focus:outline-offset-2 focus:outline-white md:text-sm"
      />
      <button
        type="submit"
        aria-label="Search"
        className="absolute right-1 top-1 grid size-9 place-items-center rounded-full bg-night text-white hover:bg-night-800"
      >
        <SearchIcon width={18} height={18} />
      </button>
      <ul
        id={listId}
        role="listbox"
        aria-label={typing ? 'Search suggestions' : 'Recent searches'}
        hidden={!expanded}
        className="absolute inset-x-0 top-full z-50 mt-2 max-h-[70vh] overflow-y-auto rounded-card bg-white py-1 shadow-lg ring-1 ring-line"
      >
        {options.map(renderOption)}
      </ul>
      <p role="status" className="sr-only">
        {open ? status : ''}
      </p>
    </form>
  )
}
