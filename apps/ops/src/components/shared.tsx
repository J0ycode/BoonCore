import { Badge, controlClass } from '@boon/ui'
import { ApiError } from '../lib/api.ts'

export const fieldClass = controlClass

/* Pagination moved to @boon/ui; re-exported so pages keep importing it from here. */
export { Pagination } from '@boon/ui'

export const errorMessage = (err: unknown, fallback = 'Something went wrong. Try again.') =>
  err instanceof ApiError ? err.message : fallback

/** Applies URL search-param changes; any change other than page sends the list back to page 1. */
export function nextParams(params: URLSearchParams, changes: Record<string, string | undefined>) {
  const next = new URLSearchParams(params)
  for (const [key, value] of Object.entries(changes)) {
    if (value) next.set(key, value)
    else next.delete(key)
  }
  if (!('page' in changes)) next.delete('page')
  return next
}

/** Quotes a CSV cell and neutralises spreadsheet formulas. */
function csvCell(value: string | number | null | undefined) {
  let s = value == null ? '' : String(value)
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d[\d.]*$/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Builds a CSV file in the browser and downloads it. */
export function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]) {
  const csv = rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/** Paise as rupees with two decimals, for CSV cells. */
export const csvRupees = (paise: number) => (paise / 100).toFixed(2)

/** Which panels list the customer: the website admin, the POS, or both. */
export function ChannelBadges({ customer }: { customer: { website: boolean; shop: boolean } }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {customer.website && <Badge tone="info">Website</Badge>}
      {customer.shop && <Badge tone="success">Shop</Badge>}
    </span>
  )
}
