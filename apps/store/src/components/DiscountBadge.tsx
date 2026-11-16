import { Badge, discountPercent } from '@boon/ui'

/**
 * Live, read-only discount for an MRP and selling price in paise (null while the field is not a valid amount).
 * Nothing when there is no discount; a warning when the price is above MRP.
 */
export function DiscountBadge({ mrp, price }: { mrp: number | null; price: number | null }) {
  if (mrp === null || price === null) return null
  if (price > mrp) return <Badge tone="critical">Above MRP</Badge>
  const off = discountPercent(price, mrp)
  return off > 0 ? <Badge tone="success">{off}% off</Badge> : null
}
