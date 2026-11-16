import { createContext, createElement, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'

/** Shell breakpoints (px): phones below `tablet`, icon rail from `tablet`, full sidebar from `desktop`. */
export const breakpoints = { cards: 640, tablet: 768, desktop: 1024 } as const

/** Lets tests and server rendering pin a viewport width; the browser otherwise reads the live window. */
const ViewportWidth = createContext<number | null>(null)

export function ViewportProvider({ width, children }: { width: number; children: ReactNode }) {
  return createElement(ViewportWidth.Provider, { value: width }, children)
}

const hasWindow = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
const query = (px: number) => `(max-width: ${px - 0.02}px)`

/**
 * True while the viewport is narrower than `px`. Listens to one media query, so it re-renders only
 * when that breakpoint is crossed, not on every resize. Without a window it assumes a desktop.
 */
export function useIsBelow(px: number): boolean {
  const pinned = useContext(ViewportWidth)
  const live = useSyncExternalStore(
    (notify) => {
      if (!hasWindow) return () => {}
      const mql = window.matchMedia(query(px))
      mql.addEventListener('change', notify)
      return () => mql.removeEventListener('change', notify)
    },
    () => (hasWindow ? window.matchMedia(query(px)).matches : false),
    () => false,
  )
  return pinned === null ? live : pinned < px
}

/** The value after it has stopped changing for `ms`, e.g. a search box before it hits the API. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}
