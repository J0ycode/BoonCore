import { launchDayShort, useLaunch } from '../lib/launch.ts'

type BadgeInput = {
  inStock: boolean
  lowStock?: boolean
  isNew?: boolean
  bestSeller?: boolean
  discountPercent: number
}

type Badge = { key: string; label: string; className: string }

const pill = 'inline-flex items-center rounded-pill px-2.5 py-0.5 text-xs font-semibold'

/** Badges in priority order. Out of stock replaces the stock and sale badges; nothing here is decorative-only text. */
export function productBadges(p: BadgeInput): Badge[] {
  const out: Badge[] = []
  if (!p.inStock) out.push({ key: 'out', label: 'Out of stock', className: `${pill} bg-white text-ink shadow-soft` })
  // Sale: the same deal badge the shop has always used for price below MRP.
  if (p.inStock && p.discountPercent > 0) out.push({ key: 'sale', label: `Sale ${p.discountPercent}% off`, className: 'badge-deal' })
  if (p.bestSeller) out.push({ key: 'best', label: 'Best seller', className: `${pill} bg-indigo text-white` })
  if (p.isNew) out.push({ key: 'new', label: 'New', className: `${pill} bg-leaf-700 text-white` })
  if (p.inStock && p.lowStock) out.push({ key: 'low', label: 'Low stock', className: `${pill} bg-tangerine-700 text-white` })
  return out
}

export function ProductBadges({ product, max, className = '' }: { product: BadgeInput; max?: number; className?: string }) {
  const { open, launchAt } = useLaunch()
  const launching: Badge[] = open ? [] : [{ key: 'launch', label: `Launching ${launchDayShort(launchAt)}`, className: `${pill} bg-sky-700 text-white` }]
  const badges = [...launching, ...productBadges(product)].slice(0, max)
  if (badges.length === 0) return null
  return (
    <ul aria-label="Product highlights" className={`flex flex-wrap gap-1.5 ${className}`}>
      {badges.map((b) => (
        <li key={b.key} className={b.className}>
          {b.label}
        </li>
      ))}
    </ul>
  )
}

/** "0-3M · 3-6M · 6-12M" with sold-out sizes struck through. */
export function SizeRun({ sizes }: { sizes?: { label: string; inStock: boolean }[] }) {
  if (!sizes || sizes.length < 2) return null
  return (
    <p className="mt-1 line-clamp-1 text-xs text-muted">
      <span className="sr-only">Sizes: </span>
      {sizes.map((s, i) => (
        <span key={s.label}>
          {i > 0 && <span aria-hidden> · </span>}
          {s.inStock ? s.label : (
            <>
              <s aria-hidden>{s.label}</s>
              <span className="sr-only">{s.label} (sold out)</span>
            </>
          )}
        </span>
      ))}
    </p>
  )
}
