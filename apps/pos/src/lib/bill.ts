import { formatPaise } from './format.ts'
import type { PaymentMethod, PosSettings, ProductHit, Receipt, ReturnCondition } from './pos.ts'

/**
 * One line of the bill being rung up; one line per variant. Amounts are paise.
 * listPrice: the variant's selling price, the lowest the biller may charge.
 * price: the charged unit price, sent to the API as unitPrice. It starts at MRP and stays within
 * [listPrice, MRP]; with no MRP above the selling price it is fixed at the selling price.
 */
export type BillLine = {
  variantId: number
  productName: string
  label: string
  sku: string
  barcode: string | null
  mrp: number
  listPrice: number
  price: number
  qty: number
  /** Shop stock when the item was added; a warning shows when qty goes beyond it. */
  stock: number
  note: string
}

export type BillDiscount = { type: 'FLAT' | 'PERCENT'; value: number } | null

export const MAX_QTY = 999

/** Highest unit price allowed: MRP, or the selling price when there is no MRP above it. */
export const maxPrice = (l: Pick<BillLine, 'mrp' | 'listPrice'>) => Math.max(l.mrp, l.listPrice)
/** True when the biller can change the price (MRP above the selling price). */
export const priceAdjustable = (l: Pick<BillLine, 'mrp' | 'listPrice'>) => l.mrp > l.listPrice
/** Same rule as the API: the charged price lies between the selling price and MRP. */
export const priceInRange = (l: Pick<BillLine, 'mrp' | 'listPrice'>, price: number) =>
  Number.isInteger(price) && price >= l.listPrice && price <= maxPrice(l)
/** Saving off MRP per unit at the charged price. */
export const unitSaving = (l: BillLine) => maxPrice(l) - l.price
export const lineSaving = (l: BillLine) => unitSaving(l) * l.qty

export const lineFromHit = (hit: ProductHit): BillLine => ({
  variantId: hit.variantId,
  productName: hit.productName,
  label: hit.label,
  sku: hit.sku,
  barcode: hit.barcode,
  mrp: hit.mrp,
  listPrice: hit.price,
  price: maxPrice({ mrp: hit.mrp, listPrice: hit.price }),
  qty: 1,
  stock: hit.quantity,
  note: '',
})

/** Adds one of `hit`, merging into its existing line. Returns the new lines and the index of the touched line. */
export function addHit(lines: BillLine[], hit: ProductHit): { lines: BillLine[]; index: number } {
  const index = lines.findIndex((l) => l.variantId === hit.variantId)
  if (index === -1) return { lines: [...lines, lineFromHit(hit)], index: lines.length }
  return {
    lines: lines.map((l, i) => (i === index ? { ...l, qty: Math.min(MAX_QTY, l.qty + 1), stock: hit.quantity } : l)),
    index,
  }
}

export const lineAmount = (l: BillLine) => l.price * l.qty
export const overStock = (l: BillLine) => l.qty > l.stock

/** Paise to add so the total lands on a whole rupee (50 paise rounds up). Matches the API. */
export const roundOffFor = (payable: number, enabled: boolean) => (enabled ? Math.round(payable / 100) * 100 - payable : 0)

export const billDiscountAmount = (subtotal: number, d: BillDiscount) =>
  !d ? 0 : d.type === 'FLAT' ? d.value : Math.round((subtotal * d.value) / 100)

export type BillTotals = {
  itemCount: number
  totalQty: number
  mrpTotal: number
  /** Discount on items: MRP minus the charged price, times qty. */
  itemSavings: number
  /** At the charged prices: what the API calls subtotal. */
  subtotal: number
  billDiscount: number
  /** Everything the customer saved: item discounts plus the bill discount. */
  totalSavings: number
  discountTooBig: boolean
  roundOff: number
  /** Taken off by Boon Credits, before round-off. */
  creditDiscount: number
  total: number
}

/** Boon Credits: 1 credit = Rs 5 off, usable only on bills of Rs 2000 or more (after discounts, before credits). */
export const CREDIT_VALUE = 500
export const CREDIT_MIN_BILL = 200_000
export const maxCredits = (balance: number, bill: number) =>
  bill < CREDIT_MIN_BILL ? 0 : Math.max(0, Math.min(balance, Math.floor(bill / CREDIT_VALUE)))

export function billTotals(lines: BillLine[], discount: BillDiscount, roundOff: boolean, creditDiscount = 0): BillTotals {
  const sum = (pick: (l: BillLine) => number) => lines.reduce((s, l) => s + pick(l), 0)
  const mrpTotal = sum((l) => maxPrice(l) * l.qty)
  const subtotal = sum(lineAmount)
  const raw = billDiscountAmount(subtotal, discount)
  const discountTooBig = raw > subtotal
  const billDiscount = discountTooBig ? 0 : raw
  const payable = subtotal - billDiscount - creditDiscount
  const round = roundOffFor(payable, roundOff)
  return {
    itemCount: lines.length,
    totalQty: sum((l) => l.qty),
    mrpTotal,
    itemSavings: mrpTotal - subtotal,
    subtotal,
    billDiscount,
    totalSavings: mrpTotal - subtotal + billDiscount,
    discountTooBig,
    roundOff: round,
    creditDiscount,
    total: payable + round,
  }
}

/**
 * Same rule as the API: STAFF beyond the bill discount cap need an owner's approval. Owners and developers never do.
 * Line prices need none: they are limited to the MRP-to-selling-price range instead.
 */
export function needsOwnerApproval(totals: BillTotals, settings: PosSettings, capped: boolean) {
  if (!capped) return false
  return totals.billDiscount * 100 > totals.subtotal * settings.maxBillDiscountPct
}

// ---- Returns ----

export type ReturnPick = { orderItemId: number; qty: number; condition: Extract<ReturnCondition, 'RESTOCK'> }

export const remainingQty = (item: Receipt['items'][number]) => item.qty - item.returnedQty

/** Returned units as the API prices them: `net` (what was paid for them) = value - takenBack + roundOff. */
export type ReturnBreakdown = { value: number; takenBack: number; roundOff: number; net: number }

export const NO_RETURN: ReturnBreakdown = { value: 0, takenBack: 0, roundOff: 0, net: 0 }

/**
 * Discount given on the whole bill: every line discount (per unit x qty) plus the bill discount and any Boon Credits
 * used (they count as bill discount); same as the API.
 */
export const billDiscountGiven = (receipt: Receipt) =>
  receipt.items.reduce((s, i) => s + i.lineDiscount * i.qty, 0) + receipt.discount + (receipt.creditDiscount ?? 0)

/** Discount still left to take back: what was given less what earlier returns took back. */
export const discountLeft = (receipt: Receipt) =>
  Math.max(0, billDiscountGiven(receipt) - receipt.returns.reduce((s, r) => s + r.discountTakenBack, 0))

/**
 * Value of `picks`, computed exactly as the API does: the return value is the price before discounts, and `takeBack`
 * (paise, chosen by the cashier, up to `discountLeft`) is the discount taken back. The net never goes over what is
 * still refundable (the discount taken back grows to fit); returning everything left refunds exactly what is still
 * refundable, the difference being the round-off.
 */
export function returnBreakdown(receipt: Receipt, picks: ReturnPick[], takeBack = 0): ReturnBreakdown {
  const active = picks.filter((p) => p.qty > 0)
  if (active.length === 0) return NO_RETURN
  const value = active.reduce((s, p) => {
    const item = receipt.items.find((i) => i.id === p.orderItemId)
    return item ? s + (item.price + item.lineDiscount) * p.qty : s
  }, 0)
  const refundable = receipt.total - receipt.returns.reduce((s, r) => s + r.refundAmount, 0)
  const returnsAll = receipt.items.every(
    (i) => remainingQty(i) === active.filter((p) => p.orderItemId === i.id).reduce((s, p) => s + p.qty, 0),
  )
  let takenBack = takeBack
  let net = value - takenBack
  if (net > refundable) {
    takenBack = value - refundable
    net = refundable
  }
  let roundOff = 0
  if (returnsAll && net < refundable) {
    roundOff = refundable - net
    net = refundable
  }
  return { value, takenBack, roundOff, net }
}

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

/**
 * How much more the new items must come to before an exchange can be completed: returns are exchange only, so the
 * new bill has to use the whole return. Zero when nothing is short, outside a return, or for a damaged-when-bought
 * return (whatever is left is refunded in cash).
 */
export function exchangeShortfall(total: number, returned: number | null, damaged: boolean) {
  return returned === null || damaged ? 0 : exchangeSplit(total, returned).refund
}

export const shortfallMessage = (short: number) => `No refunds — add items worth at least ${formatPaise(short)} more`

/** Saving off MRP on one printed item, per unit and for its qty. Works for old bills too (MRP is stored per item). */
export const itemSaving = (item: Receipt['items'][number]) => {
  const unit = Math.max(0, item.mrp - item.price)
  return { unit, total: unit * item.qty }
}

/** A bill's savings: the discount on items off MRP, and that plus the bill discount. */
export function receiptSavings(r: Receipt) {
  const itemSavings = r.items.reduce((s, i) => s + itemSaving(i).total, 0)
  return { itemSavings, totalSavings: itemSavings + r.discount }
}

export type ReceiptRow = { label: string; value: string; strong?: boolean }

const signed = (paise: number) => `${paise > 0 ? '+' : '−'}${formatPaise(Math.abs(paise))}`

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
    { label: 'Total of new items', value: formatPaise(newTotal) },
    { label: `Less: Return value${from ? ` (${from})` : ''}`, value: `−${formatPaise(ret.value)}` },
  ]
  if (ret.takenBack > 0) rows.push({ label: 'Add: Discount taken back on returned items', value: `+${formatPaise(ret.takenBack)}` })
  if (ret.roundOff !== 0) rows.push({ label: 'Round off on return', value: signed(-ret.roundOff) })
  const { due, refund } = exchangeSplit(newTotal, ret.net)
  return [
    ...rows,
    refund > 0 && refundLabel
      ? { label: refundLabel, value: formatPaise(refund), strong: true }
      : { label: 'Total amount to pay', value: formatPaise(due), strong: true },
  ]
}

/**
 * The totals block of a printed bill, top to bottom. An exchange bill continues with the exchange rows above; any
 * other bill ends at "Total" as before.
 */
export function receiptTotalRows(r: Receipt): ReceiptRow[] {
  const { itemSavings, totalSavings } = receiptSavings(r)
  const rows: ReceiptRow[] = [{ label: itemSavings > 0 ? 'Subtotal (at MRP)' : 'Subtotal', value: formatPaise(r.subtotal + itemSavings) }]
  if (itemSavings > 0) rows.push({ label: 'Discount on items (off MRP)', value: `−${formatPaise(itemSavings)}` })
  if (r.discount > 0) rows.push({ label: 'Bill discount', value: `−${formatPaise(r.discount)}` })
  if (r.creditDiscount) rows.push({ label: `Boon Credits (${r.creditsRedeemed})`, value: `−${formatPaise(r.creditDiscount)}` })
  if (r.roundOff !== 0) rows.push({ label: 'Round off', value: signed(r.roundOff) })
  const saved: ReceiptRow[] = totalSavings > 0 ? [{ label: 'You saved', value: formatPaise(totalSavings), strong: true }] : []
  if (r.exchangeCredit <= 0) return [...rows, { label: 'Total', value: formatPaise(r.total), strong: true }, ...saved]
  const x = r.exchangeReturn
  const ret = x
    ? { value: x.returnValue, takenBack: x.discountTakenBack, roundOff: x.roundOff, net: x.netReturn }
    : { value: r.exchangeCredit, takenBack: 0, roundOff: 0, net: r.exchangeCredit }
  // Bills from before exchange-only returns may show a refund; since then only a damaged-when-bought return pays out.
  const label = x?.damagedRefund ? DAMAGED_REFUND_LABEL : 'Refund to customer'
  return [...rows, ...exchangeRows(r.total, ret, r.exchangedFrom, label), ...saved]
}

/** A return on the original bill: the return value, less the discount taken back, then the amount refunded. */
export function returnRows(r: Receipt['returns'][number], heading: string): ReceiptRow[] {
  if (r.discountTakenBack === 0 && r.roundOff === 0) return [{ label: heading, value: `−${formatPaise(r.refundAmount)}` }]
  const rows: ReceiptRow[] = [
    { label: heading, value: '' },
    { label: 'Return value', value: formatPaise(r.returnValue) },
  ]
  if (r.discountTakenBack > 0) rows.push({ label: 'Less: Discount taken back', value: `−${formatPaise(r.discountTakenBack)}` })
  if (r.roundOff !== 0) rows.push({ label: 'Round off', value: signed(r.roundOff) })
  return [...rows, { label: r.exchangeAmount > 0 ? 'Return credit' : r.damaged ? DAMAGED_REFUND_LABEL : 'Refund amount', value: `−${formatPaise(r.refundAmount)}`, strong: true }]
}

// ---- Payment ----

export type PayMode = PaymentMethod | 'SPLIT'
export type PayState = {
  mode: PayMode
  /** Cash handed over, in paise; null means exact. */
  tendered: number | null
  split: Record<PaymentMethod, number>
  refs: { UPI: string; CARD: string }
}

export const emptyPay = (): PayState => ({ mode: 'CASH', tendered: null, split: { CASH: 0, UPI: 0, CARD: 0 }, refs: { UPI: '', CARD: '' } })

export type Settlement = {
  payments: { method: PaymentMethod; amount: number; reference?: string }[]
  cashTendered?: number
  change: number
  /** Still to collect (split only); negative when overpaid. */
  remaining: number
  problem: string | null
}

const ref = (pay: PayState, m: PaymentMethod) => (m === 'CASH' ? undefined : pay.refs[m].trim() || undefined)

/** Turns the payment panel into API payments for `due` paise, with the change and anything blocking completion. */
export function settle(pay: PayState, due: number): Settlement {
  if (due <= 0) return { payments: [], change: 0, remaining: 0, problem: null }
  if (pay.mode === 'CASH') {
    const tendered = pay.tendered ?? due
    return {
      payments: [{ method: 'CASH', amount: due }],
      cashTendered: tendered,
      change: Math.max(0, tendered - due),
      remaining: 0,
      problem: tendered < due ? 'Cash given is less than the amount due' : null,
    }
  }
  if (pay.mode !== 'SPLIT') {
    return { payments: [{ method: pay.mode, amount: due, reference: ref(pay, pay.mode) }], change: 0, remaining: 0, problem: null }
  }
  const methods: PaymentMethod[] = ['CASH', 'UPI', 'CARD']
  const payments = methods.filter((m) => pay.split[m] > 0).map((m) => ({ method: m, amount: pay.split[m], reference: ref(pay, m) }))
  const paid = payments.reduce((s, p) => s + p.amount, 0)
  const cash = pay.split.CASH
  const tendered = pay.tendered ?? cash
  const remaining = due - paid
  let problem: string | null = null
  if (remaining > 0) problem = 'Split payments are short of the amount due'
  else if (remaining < 0) problem = 'Split payments are more than the amount due'
  else if (tendered < cash) problem = 'Cash given is less than the cash part'
  return {
    payments,
    cashTendered: cash > 0 ? tendered : undefined,
    change: cash > 0 ? Math.max(0, tendered - cash) : 0,
    remaining,
    problem,
  }
}
