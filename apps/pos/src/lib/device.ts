import { useSyncExternalStore } from 'react'

/** The counter/device name ("Counter 1"), set once per device. Storage can be blocked, so access is guarded. */
const KEY = 'boon-pos-counter'
const listeners = new Set<() => void>()

function read(): string {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

let current = read()

export function setCounterName(name: string) {
  current = name.trim().slice(0, 40)
  try {
    if (current) localStorage.setItem(KEY, current)
    else localStorage.removeItem(KEY)
  } catch {
    // Storage blocked: the name still holds for this tab.
  }
  listeners.forEach((l) => l())
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useCounterName = () => useSyncExternalStore(subscribe, () => current)
