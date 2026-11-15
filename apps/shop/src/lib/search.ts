import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { get } from './api.ts'

export type Suggestion = {
  products: { id: number; name: string; slug: string; price: number; mrp: number; image: { url: string; alt: string } | null }[]
  categories: { name: string; slug: string }[]
}

export const SUGGEST_MIN = 2

/** The value, once it has stopped changing for `ms`. */
export function useDebounced<T>(value: T, ms = 150): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return settled
}

/** Typeahead results. TanStack Query aborts the request when the term changes before it finishes. */
export function useSuggest(term: string) {
  const q = term.trim().toLowerCase()
  return useQuery({
    queryKey: ['suggest', q],
    queryFn: ({ signal }) => get<Suggestion>(`/search/suggest?q=${encodeURIComponent(q)}`, signal),
    enabled: q.length >= SUGGEST_MIN,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
}

/**
 * Next highlighted option for an ARIA combobox listbox. -1 means nothing is highlighted
 * (focus reads as "on the input"); arrows wrap through that position.
 */
export function moveActive(current: number, count: number, key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End'): number {
  if (count <= 0) return -1
  switch (key) {
    case 'ArrowDown':
      return current >= count - 1 ? -1 : current + 1
    case 'ArrowUp':
      return current <= -1 ? count - 1 : current - 1
    case 'Home':
      return 0
    case 'End':
      return count - 1
  }
}

const RECENT_KEY = 'boon:recent-searches'
const RECENT_MAX = 5

export function recentSearches(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string').slice(0, RECENT_MAX) : []
  } catch {
    return []
  }
}

/** Saves a term at the front of the recent list (case-insensitive de-duplication). Storage failures are ignored. */
export function rememberSearch(term: string): string[] {
  const t = term.trim()
  if (!t) return recentSearches()
  const next = [t, ...recentSearches().filter((s) => s.toLowerCase() !== t.toLowerCase())].slice(0, RECENT_MAX)
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch {
    // Private mode or full storage: recent searches simply are not kept.
  }
  return next
}

export function clearRecentSearches() {
  try {
    localStorage.removeItem(RECENT_KEY)
  } catch {
    // Nothing stored to clear.
  }
}
