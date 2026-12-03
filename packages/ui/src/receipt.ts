/** A POS bill as the API's receipt endpoints return it (toReceipt in the API's pos service). Money in paise. */
export type ReceiptPaymentMethod = 'CASH' | 'CARD' | 'UPI'
export type ReceiptReturnCondition = 'RESTOCK' | 'DAMAGED'

export type ReceiptData = {
  brand: string
  orderNo: string
  createdAt: string
  /** Last IST day (YYYY-MM-DD) staff may take a return or exchange; owners have no limit. */
  returnBy: string
  shop: { id: number; name: string; code: string; address: string | null; phone: string | null; billPrefix: string | null }
  cashierName: string
  assistedByName: string | null
  /** Staff codes for the "Billed:" line ("03"); null or left out by older APIs: name initials are shown instead. */
  cashierCode?: string | null
  assistedByCode?: string | null
  approverName: string | null
  /** Last edit within the 60-minute window and who made it; null when never edited. Older APIs leave them out. */
  editedAt?: string | null
  editedByName?: string | null
  /** Whether the bill can be edited now (no time limit; returns, exchanges and cancellation block it). */
  editable?: boolean
  customer: { name: string; phone: string } | null
  items: { id: number; productName: string; variantLabel: string; sku: string; price: number; mrp: number; qty: number; lineDiscount: number; returnedQty: number }[]
  subtotal: number
  discount: number
  roundOff: number
  total: number
  exchangeCredit: number
  /** Boon Credits used (and the paise they took off), earned by this bill, and the customer's balance now. */
  creditsRedeemed?: number
  creditDiscount?: number
  creditsEarned?: number
  creditBalance?: number | null
  exchangedFrom: string | null
  /** Exchange bills: the return applied to this bill. netReturn is what was paid for the returned units. */
  exchangeReturn: {
    returnValue: number
    discountTakenBack: number
    roundOff: number
    netReturn: number
    /** Cash paid back for items damaged when bought. Missing on bills from older servers. */
    damagedRefund?: number
  } | null
  payments: { method: ReceiptPaymentMethod | null; amount: number; reference: string | null }[]
  cashTendered: number
  changeGiven: number
  returns: {
    number: string
    createdAt: string
    refundMethod: ReceiptPaymentMethod
    refundAmount: number
    /** Price of the returned units before discounts; refundAmount = returnValue - discountTakenBack + roundOff. */
    returnValue: number
    discountTakenBack: number
    roundOff: number
    exchangeAmount: number
    /** Damaged when bought, refunded in cash. Missing on bills from older servers. */
    damaged?: boolean
    refundReference: string | null
    reason: string | null
    items: { orderItemId: number; qty: number; amount: number; discountShare: number; condition: ReceiptReturnCondition }[]
  }[]
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
/** Paise to "₹1,299" (drops ".00" for whole rupees), the same as the apps' formatPaise. */
export const receiptPaise = (paise: number) => inr.format(paise / 100).replace(/\.00$/, '')

const istDateTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
/** An instant as an IST date and time, e.g. "23 Nov 2026, 4:05 pm". */
export const receiptIst = (iso: string) => istDateTime.format(new Date(iso))

const istClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false })
/** An instant as a 24-hour IST time, e.g. "14:32", for the receipt's "Edited" marker. */
export const receiptClock = (iso: string) => istClock.format(new Date(iso))

const METHOD_LABELS: Record<ReceiptPaymentMethod, string> = { CASH: 'Cash', CARD: 'Card', UPI: 'UPI' }
export const receiptMethodLabel = (m: ReceiptPaymentMethod | null) => (m ? METHOD_LABELS[m] : '—')

/** "919876543210" → "+91 98765 43210"; other lengths are shown as +digits. */
export function formatWhatsapp(digits: string): string {
  return digits.length === 12 && digits.startsWith('91') ? `+91 ${digits.slice(2, 7)} ${digits.slice(7)}` : `+${digits}`
}

export type ReturnBreakdown = { value: number; takenBack: number; roundOff: number; net: number }

/**
 * An exchange: the returned value pays for the new items first. `credit` is the part it covers, `due` what the
 * customer still pays and `refund` what goes back to them. `returned` is null outside a return (nothing changes).
 */
export function exchangeSplit(total: number, returned: number | null) {
  const credit = returned === null ? 0 : Math.min(returned, total)
  return { credit, due: total - credit, refund: returned === null ? 0 : returned - credit }
}

/** Returns are exchange only; the one refund is cash for items damaged when bought. */
export const DAMAGED_REFUND_LABEL = 'Damaged item — cash refund'

/** Saving off MRP on one printed item, per unit and for its qty. Works for old bills too (MRP is stored per item). */
export const itemSaving = (item: ReceiptData['items'][number]) => {
  const unit = Math.max(0, item.mrp - item.price)
  return { unit, total: unit * item.qty }
}

/** A bill's savings: the discount on items off MRP, and that plus the bill discount. */
export function receiptSavings(r: ReceiptData) {
  const itemSavings = r.items.reduce((s, i) => s + itemSaving(i).total, 0)
  return { itemSavings, totalSavings: itemSavings + r.discount }
}

export type ReceiptRow = { label: string; value: string; strong?: boolean }

const signed = (paise: number) => `${paise > 0 ? '+' : '−'}${receiptPaise(Math.abs(paise))}`

/**
 * An exchange, top to bottom: total of new items, less the return value (price before discounts), add the discount
 * taken back on the returned items, any round-off refunded with them, then what the customer pays or gets back.
 * `refundLabel` names money paid back; null when none may be (an exchange-only return), so it reads as ₹0 to pay.
 */
export function exchangeRows(
  newTotal: number,
  ret: ReturnBreakdown,
  from: string | null = null,
  refundLabel: string | null = 'Refund to customer',
): ReceiptRow[] {
  const rows: ReceiptRow[] = [
    { label: 'Total of new items', value: receiptPaise(newTotal) },
    { label: `Less: Return value${from ? ` (${from})` : ''}`, value: `−${receiptPaise(ret.value)}` },
  ]
  if (ret.takenBack > 0) rows.push({ label: 'Add: Discount taken back on returned items', value: `+${receiptPaise(ret.takenBack)}` })
  if (ret.roundOff !== 0) rows.push({ label: 'Round off on return', value: signed(-ret.roundOff) })
  const { due, refund } = exchangeSplit(newTotal, ret.net)
  return [
    ...rows,
    refund > 0 && refundLabel
      ? { label: refundLabel, value: receiptPaise(refund), strong: true }
      : { label: 'Total amount to pay', value: receiptPaise(due), strong: true },
  ]
}

/**
 * The totals block of a printed bill, top to bottom. An exchange bill continues with the exchange rows above; any
 * other bill ends at "Total" as before.
 */
export function receiptTotalRows(r: ReceiptData): ReceiptRow[] {
  const { itemSavings, totalSavings } = receiptSavings(r)
  const rows: ReceiptRow[] = [{ label: itemSavings > 0 ? 'Subtotal (at MRP)' : 'Subtotal', value: receiptPaise(r.subtotal + itemSavings) }]
  if (itemSavings > 0) rows.push({ label: 'Discount on items (off MRP)', value: `−${receiptPaise(itemSavings)}` })
  if (r.discount > 0) rows.push({ label: 'Bill discount', value: `−${receiptPaise(r.discount)}` })
  if (r.creditDiscount) rows.push({ label: `Boon Credits (${r.creditsRedeemed})`, value: `−${receiptPaise(r.creditDiscount)}` })
  if (r.roundOff !== 0) rows.push({ label: 'Round off', value: signed(r.roundOff) })
  const saved: ReceiptRow[] = totalSavings > 0 ? [{ label: 'You saved', value: receiptPaise(totalSavings), strong: true }] : []
  if (r.exchangeCredit <= 0) return [...rows, { label: 'Total', value: receiptPaise(r.total), strong: true }, ...saved]
  const x = r.exchangeReturn
  const ret = x
    ? { value: x.returnValue, takenBack: x.discountTakenBack, roundOff: x.roundOff, net: x.netReturn }
    : { value: r.exchangeCredit, takenBack: 0, roundOff: 0, net: r.exchangeCredit }
  // Bills from before exchange-only returns may show a refund; since then only a damaged-when-bought return pays out.
  const label = x?.damagedRefund ? DAMAGED_REFUND_LABEL : 'Refund to customer'
  return [...rows, ...exchangeRows(r.total, ret, r.exchangedFrom, label), ...saved]
}

/** A return on the original bill: the return value, less the discount taken back, then the amount refunded. */
export function returnRows(r: ReceiptData['returns'][number], heading: string): ReceiptRow[] {
  if (r.discountTakenBack === 0 && r.roundOff === 0) return [{ label: heading, value: `−${receiptPaise(r.refundAmount)}` }]
  const rows: ReceiptRow[] = [
    { label: heading, value: '' },
    { label: 'Return value', value: receiptPaise(r.returnValue) },
  ]
  if (r.discountTakenBack > 0) rows.push({ label: 'Less: Discount taken back', value: `−${receiptPaise(r.discountTakenBack)}` })
  if (r.roundOff !== 0) rows.push({ label: 'Round off', value: signed(r.roundOff) })
  return [...rows, { label: r.exchangeAmount > 0 ? 'Return credit' : r.damaged ? DAMAGED_REFUND_LABEL : 'Refund amount', value: `−${receiptPaise(r.refundAmount)}`, strong: true }]
}

/** The heading of a return on the printed bill: its number, how it was settled, and whether anything came back damaged. */
export const returnHeading = (r: ReceiptData['returns'][number]) =>
  `Return ${r.number} · ${r.exchangeAmount > 0 ? 'Exchange' : r.damaged ? DAMAGED_REFUND_LABEL : receiptMethodLabel(r.refundMethod)}${r.items.some((i) => i.condition === 'DAMAGED') ? ' · damaged' : ''}`

/** Up to two uppercase letters from the first name, skipping spaces and punctuation ("k. anitha" gives "K"). */
const firstNameLetters = (name: string | null) => {
  const first = (name ?? '').split(/\s+/).find((word) => /\p{L}/u.test(word)) ?? ''
  return (first.match(/\p{L}/gu) ?? []).slice(0, 2).join('').toUpperCase()
}

/** Initials for the "Billed:" line on the printed bill: biller then assistant, e.g. "ANRA", never full names. */
export const billedInitials = (cashierName: string | null, assistedByName: string | null) =>
  `${firstNameLetters(cashierName)}${firstNameLetters(assistedByName)}`

/**
 * The "Billed:" line: the biller's staff code then the assistant's, e.g. "0307", or "03" when nobody assisted. A
 * person without a code (bills and accounts from before codes) shows their name initials instead.
 */
export function billedLabel(d: Pick<ReceiptData, 'cashierName' | 'assistedByName' | 'cashierCode' | 'assistedByCode'>) {
  const cashier = d.cashierCode || firstNameLetters(d.cashierName)
  const assisted = d.assistedByName || d.assistedByCode ? d.assistedByCode || firstNameLetters(d.assistedByName) : ''
  return `${cashier}${assisted}`
}
