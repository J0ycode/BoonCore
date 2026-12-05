import { useEffect } from 'react'
import { request } from './api.ts'

const KEY = 'bb_visitor'
const BEAT_MS = 60_000

/** A random id for this browser, kept in localStorage. Not linked to any account; the server stores only its hash. */
function visitorId() {
  try {
    let id = localStorage.getItem(KEY)
    if (!id || !/^[\w-]{16,64}$/.test(id)) {
      id = crypto.randomUUID()
      localStorage.setItem(KEY, id)
    }
    return id
  } catch {
    return null
  }
}

/** Anonymous "on the website now" heartbeat for the admin dashboard: once a minute while the tab is visible. */
export function useVisitHeartbeat() {
  useEffect(() => {
    const id = visitorId()
    if (!id) return
    const beat = () => {
      if (document.visibilityState === 'visible') request('POST', '/visit', { id }).catch(() => {})
    }
    beat()
    const t = setInterval(beat, BEAT_MS)
    document.addEventListener('visibilitychange', beat)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', beat)
    }
  }, [])
}
