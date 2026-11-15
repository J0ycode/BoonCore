import { useSyncExternalStore } from 'react'

/** The shop this device sells for, kept per device. Storage can be unavailable (private mode), so reads and writes are guarded. */
const KEY = 'boon-pos-shop'
const listeners = new Set<() => void>()

function read(): number | null {
  try {
    const n = Number(localStorage.getItem(KEY))
    return Number.isInteger(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

let current = read()

export function setShopId(id: number | null) {
  current = id
  try {
    if (id === null) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, String(id))
  } catch {
    // Storage blocked: the choice still holds for this tab.
  }
  listeners.forEach((l) => l())
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useShopId = () => useSyncExternalStore(subscribe, () => current)
