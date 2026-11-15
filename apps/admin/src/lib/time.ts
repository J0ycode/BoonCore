/** "just now", "2 min ago", "1 h ago" for a past instant. */
export function formatAge(fromMs: number, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - fromMs) / 1000))
  if (sec < 60) return 'just now'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min} min ago`
  return `${Math.floor(min / 60)} h ago`
}

/** Remaining time as "m:ss", or null once expired. */
export function formatTimeLeft(untilMs: number, nowMs: number): string | null {
  const sec = Math.ceil((untilMs - nowMs) / 1000)
  if (sec <= 0) return null
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
}
