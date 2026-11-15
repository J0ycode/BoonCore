const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })

/** Paise to "₹1,299" (drops ".00" for whole rupees). */
export const formatPaise = (paise: number) => inr.format(paise / 100).replace(/\.00$/, '')

/** "1299.50" or "1,299" to paise; null when the text is not a valid non-negative amount with at most 2 decimals. */
export function parseRupees(text: string): number | null {
  const clean = text.replace(/[,\s₹]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null
  return Math.round(Number(clean) * 100)
}

const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
export const formatDateTime = (iso: string) => dateTime.format(new Date(iso))
