import type { BadgeCounts } from './nav.ts'

export type BadgeApp = 'store' | 'pos' | 'admin' | 'ops'

/** Polled while the tab is visible (TanStack Query pauses intervals in background tabs). */
export const BADGE_POLL_MS = 45_000

/** Every app's badge query starts with this, so one invalidateQueries({ queryKey: badgesKey }) refreshes it. */
export const badgesKey = ['badges'] as const
export const badgesQueryKey = (app: BadgeApp, locationId?: number) => [...badgesKey, app, locationId ?? null] as const

/** Counts of waiting work per nav item, from GET /api/admin/badges (scoped by role and, for the POS, the shop). */
export async function fetchBadges(app: BadgeApp, locationId?: number): Promise<BadgeCounts> {
  const query = new URLSearchParams({ app })
  if (locationId) query.set('locationId', String(locationId))
  const res = await fetch(`/api/admin/badges?${query}`, { credentials: 'same-origin' })
  if (!res.ok) throw new Error(`Badges API ${res.status}`)
  return ((await res.json()) as { badges: BadgeCounts }).badges
}

/** Query options for an app shell; spread into useQuery. */
export const badgesQuery = (app: BadgeApp, locationId?: number, enabled = true) => ({
  queryKey: badgesQueryKey(app, locationId),
  queryFn: () => fetchBadges(app, locationId),
  enabled,
  refetchInterval: BADGE_POLL_MS,
  staleTime: 15_000,
  // A failed count must never block navigation; the badge just stays as it was.
  retry: false,
})
