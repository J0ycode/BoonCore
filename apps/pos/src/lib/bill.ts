import { formatPaise } from './format.ts'
import type { PaymentMethod, PosSettings, ProductHit, Receipt, ReturnCondition } from './pos.ts'

/**
 * One line of the bill being rung up; one line per variant. Amounts are paise.
 * price: selling price per unit (list price unless overridden, never above MRP).
 * discountPerUnit: line discount taken off each unit. The API receives unitPrice = price - discountPerUnit.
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
  discountPerUnit: number
  qty: number
  /** Shop stock when the item was added; a warning shows when qty goes beyond it. */
  stock: number
  note: string
}

export type BillDiscount = { type: 'FLAT' | 'PERCENT'; value: number } | null

export const MAX_QTY = 999

export const lineFromHit = (hit: ProductHit): BillLine => ({
  variantId: hit.variantId,
  productName: hit.productName,
  label: hit.label,
  sku: hit.sku,
  barcode: hit.barcode,
  mrp: hit.mrp,
  listPrice: hit.price,
  price: hit.price,
  discountPerUnit: 0,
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

export const unitNet = (l: BillLine) => l.price - l.discountPerUnit
export const lineAmount = (l: BillLine) => unitNet(l) * l.qty
export const overStock = (l: BillLine) => l.qty > l.stock

/** Paise to add so the total lands on a whole rupee (50 paise rounds up). Matches the API. */
export const roundOffFor = (payable: number, enabled: boolean) => (enabled ? Math.round(payable / 100) * 100 - payable : 0)

export const billDiscountAmount = (subtotal: number, d: BillDiscount) =>
  !d ? 0 : d.type === 'FLAT' ? d.value : Math.round((subtotal * d.value) / 100)

export type BillTotals = {
  itemCount: number
  totalQty: number
  mrpTotal: number
  /** MRP minus selling price, including price overrides. */
  itemSavings: number
  lineDiscounts: number
  /** After line discounts: what the API calls subtotal. */
  subtotal: number
  billDiscount: number
  discountTooBig: boolean
  roundOff: number
  total: number
}

export function billTotals(lines: BillLine[], discount: BillDiscount, roundOff: boolean): BillTotals {
  const sum = (pick: (l: BillLine) => number) => lines.reduce((s, l) => s + pick(l), 0)
  const mrpTotal = sum((l) => l.mrp * l.qty)
  const priceTotal = sum((l) => l.price * l.qty)
  const lineDiscounts = sum((l) => l.discountPerUnit * l.qty)
  const subtotal = priceTotal - lineDiscounts
  const raw = billDiscountAmount(subtotal, discount)
  const discountTooBig = raw > subtotal
  const billDiscount = discountTooBig ? 0 : raw
  const payable = subtotal - billDiscount
  const round = roundOffFor(payable, roundOff)
  return {
    itemCount: lines.length,
    totalQty: sum((l) => l.qty),
    mrpTotal,
    itemSavings: mrpTotal - priceTotal,
    lineDiscounts,
    subtotal,
    billDiscount,
    discountTooBig,
    roundOff: round,
    total: payable + round,
  }
}

/** Whole-number percent off the list price, as the API measures the staff cap. */
export const lineDiscountPct = (l: BillLine) => (l.listPrice === 0 ? 0 : ((l.listPrice - unitNet(l)) * 100) / l.listPrice)

/** Same rule as the API: STAFF beyond either cap need an owner's approval. Owners and developers never do. */
export function needsOwnerApproval(lines: BillLine[], totals: BillTotals, settings: PosSettings, capped: boolean) {
  if (!capped) return false
  const overLine = lines.some((l) => (l.listPrice - unitNet(l)) * 100 > l.listPrice * settings.maxLineDiscountPct)
  const overBill = totals.billDiscount * 100 > totals.subtotal * settings.maxBillDiscountPct
  return overLine || overBill
}

// ---- Returns ----

export type ReturnPick = { orderItemId: number; qty: number; condition: Extract<ReturnCondition, 'RESTOCK'> }

export const remainingQty = (item: Receipt['items'][number]) => item.qty - item.returnedQty

/**
 * Refund value of `picks`, computed exactly as the API does: each line refunds its share of the bill after the bill
 * discount, rounded per line, and returning everything left (or going over) refunds exactly what is still refundable.
 */
export function returnValue(receipt: Receipt, picks: ReturnPick[]): number {
  const active = picks.filter((p) => p.qty > 0)
  if (active.length === 0) return 0
  let sum = active.reduce((s, p) => {
    const item = receipt.items.find((i) => i.id === p.orderItemId)
    return s + (!item || receipt.subtotal === 0 ? 0 : Math.round((item.price * p.qty * receipt.total) / receipt.subtotal))
  }, 0)
  const refundable = receipt.total - receipt.returns.reduce((s, r) => s + r.refundAmount, 0)
  const returnsAll = receipt.items.every(
    (i) => remainingQty(i) === active.filter((p) => p.orderItemId === i.id).reduce((s, p) => s + p.qty, 0),
  )
  if (returnsAll || sum > refundable) sum = refundable
  return sum
}

/**
 * An exchange: the returned value pays for the new items first. `credit` is the part it covers, `due` what the
 * customer still pays and `refund` what goes back to them. `returned` is null outside a return (nothing changes).
 */
export function exchangeSplit(total: number, returned: number | null) {
  const credit = returned === null ? 0 : Math.min(returned, total)
  return { credit, due: total - credit, refund: returned === null ? 0 : returned - credit }
}

export type ReceiptRow = { label: string; value: string; strong?: boolean }

/**
 * The totals block of a printed bill, top to bottom. An exchange bill reads: total of new items, less the return
 * value, then the amount the customer pays; any other bill ends at "Total" as before.
 */
export function receiptTotalRows(r: Receipt): ReceiptRow[] {
  const rows: ReceiptRow[] = [{ label: 'Subtotal', value: formatPaise(r.subtotal) }]
  if (r.discount > 0) rows.push({ label: 'Discount', value: `−${formatPaise(r.discount)}` })
  if (r.roundOff !== 0) rows.push({ label: 'Round off', value: `${r.roundOff > 0 ? '+' : '−'}${formatPaise(Math.abs(r.roundOff))}` })
  if (r.exchangeCredit <= 0) return [...rows, { label: 'Total', value: formatPaise(r.total), strong: true }]
  return [
    ...rows,
    { label: 'Total of new items', value: formatPaise(r.total) },
    { label: `Less: Return value${r.exchangedFrom ? ` (${r.exchangedFrom})` : ''}`, value: `−${formatPaise(r.exchangeCredit)}` },
    { label: 'Total amount to pay', value: formatPaise(r.total - r.exchangeCredit), strong: true },
  ]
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
