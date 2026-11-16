import type { IconName } from './Icon.tsx'

export type ShellNavItem = {
  to: string
  label: string
  icon: IconName
  end?: boolean
  /** Key into the app's badge counts, e.g. "transfers"; the item shows that number when it is above 0. */
  badgeKey?: string
  /** Shown as a dot instead of a number, e.g. "check in today". */
  badgeDot?: boolean
  /** Loads the page's code ahead of the click (hover, focus or touch). */
  prefetch?: () => unknown
}
export type ShellNavSection = { id: string; label?: string; items: ShellNavItem[] }
export type BadgeCounts = Record<string, number | undefined>

/** 0 hides the badge; 1–9 as is; anything larger reads "9+". */
export function formatBadge(count: number | undefined): string | null {
  if (!count || count < 1) return null
  return count > 9 ? '9+' : String(Math.floor(count))
}

export const itemCount = (item: ShellNavItem, counts: BadgeCounts | undefined) =>
  item.badgeKey ? Math.max(0, counts?.[item.badgeKey] ?? 0) : 0

/** Accessible name for a nav link with waiting work, e.g. "Transfers, 3 to check". */
export function badgeLabel(item: ShellNavItem, counts: BadgeCounts | undefined): string {
  const n = itemCount(item, counts)
  if (!n) return item.label
  return item.badgeDot ? `${item.label}, needs attention` : `${item.label}, ${n} to check`
}

/** Splits "/products?tab=live" into its path and query. */
const splitTo = (to: string) => {
  const q = to.indexOf('?')
  return q < 0 ? { path: to, search: '' } : { path: to.slice(0, q), search: to.slice(q + 1) }
}

/** How well an item matches the current URL: 0 is no match, longer paths and matching queries win. */
function matchScore(item: ShellNavItem, pathname: string, search: string): number {
  const { path, search: want } = splitTo(item.to)
  const exact = pathname === path || pathname === `${path}/`
  const nested = path !== '/' && pathname.startsWith(`${path}/`)
  if (!exact && !(nested && !item.end)) return 0
  if (want) {
    const have = new URLSearchParams(search)
    for (const [k, v] of new URLSearchParams(want)) if (have.get(k) !== v) return 0
    return path.length + 2
  }
  return path.length + 1
}

/** The single nav item for the current URL (the most specific match), so only one link is ever highlighted. */
export function activeNavItem(items: ShellNavItem[], pathname: string, search = ''): ShellNavItem | undefined {
  let best: ShellNavItem | undefined
  let bestScore = 0
  for (const item of items) {
    const score = matchScore(item, pathname, search)
    if (score > bestScore) {
      best = item
      bestScore = score
    }
  }
  return best
}

/** Badge total for the bottom bar's "More": every badged item that is not already a tab. */
export function moreCount(sections: ShellNavSection[], tabs: ShellNavItem[], counts: BadgeCounts | undefined): number {
  const shown = new Set(tabs.map((t) => t.badgeKey).filter(Boolean))
  const seen = new Set<string>()
  let total = 0
  for (const item of sections.flatMap((s) => s.items)) {
    if (!item.badgeKey || shown.has(item.badgeKey) || seen.has(item.badgeKey) || item.badgeDot) continue
    seen.add(item.badgeKey)
    total += itemCount(item, counts)
  }
  return total
}

/** Title for the phone app bar and whether the page sits below its nav item (so it gets a back arrow). */
export function shellTitle(items: ShellNavItem[], pathname: string, search = '') {
  const item = activeNavItem(items, pathname, search)
  if (!item) return { title: undefined, backTo: undefined }
  const { path } = splitTo(item.to)
  const deeper = pathname.replace(/\/$/, '') !== path.replace(/\/$/, '') && path !== '/'
  return { title: item.label, backTo: deeper ? item.to : undefined }
}
