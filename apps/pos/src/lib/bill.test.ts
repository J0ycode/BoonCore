import { describe, expect, it } from 'vitest'
import {
  addHit,
  billTotals,
  emptyPay,
  exchangeSplit,
  needsOwnerApproval,
  receiptTotalRows,
  returnValue,
  roundOffFor,
  settle,
  type BillLine,
} from './bill.ts'
import { formatPaise } from './format.ts'
import type { ProductHit, Receipt } from './pos.ts'

const hit = (over: Partial<ProductHit> = {}): ProductHit => ({
  variantId: 1,
  productName: 'Romper',
  category: 'Clothing',
  label: 'S',
  sku: 'R-S',
  barcode: null,
  price: 50_000,
  mrp: 60_000,
  imageUrl: null,
  quantity: 5,
  ...over,
})

const settings = { maxLineDiscountPct: 20, maxBillDiscountPct: 10, roundOff: true }

describe('bill math', () => {
  it('merges repeated scans into one line', () => {
    const one = addHit([], hit())
    const two = addHit(one.lines, hit())
    expect(two.lines).toHaveLength(1)
    expect(two.lines[0].qty).toBe(2)
    expect(two.index).toBe(0)
  })

  it('totals MRP savings, line discounts, bill discount and round-off', () => {
    const lines: BillLine[] = [
      { ...addHit([], hit()).lines[0], qty: 2, discountPerUnit: 1_000 },
      { ...addHit([], hit({ variantId: 2, price: 29_950, mrp: 29_950 })).lines[0] },
    ]
    const t = billTotals(lines, { type: 'PERCENT', value: 10 }, true)
    expect(t).toMatchObject({ itemCount: 2, totalQty: 3, mrpTotal: 149_950, itemSavings: 20_000, lineDiscounts: 2_000 })
    expect(t.subtotal).toBe(127_950)
    expect(t.billDiscount).toBe(12_795)
    // 115,155 paise rounds to 115,200.
    expect(t.roundOff).toBe(45)
    expect(t.total).toBe(115_200)
    expect(billTotals(lines, { type: 'PERCENT', value: 10 }, false)).toMatchObject({ roundOff: 0, total: 115_155 })
  })

  it('rounds 50 paise up and 49 down', () => {
    expect(roundOffFor(29_950, true)).toBe(50)
    expect(roundOffFor(29_949, true)).toBe(-49)
    expect(roundOffFor(30_000, true)).toBe(0)
  })

  it('flags a flat discount bigger than the bill instead of going negative', () => {
    const t = billTotals(addHit([], hit()).lines, { type: 'FLAT', value: 60_000 }, true)
    expect(t).toMatchObject({ discountTooBig: true, billDiscount: 0, total: 50_000 })
  })

  it('asks for approval only for capped staff beyond either limit', () => {
    const base = addHit([], hit()).lines
    const overLine = [{ ...base[0], price: 39_000 }]
    expect(needsOwnerApproval(overLine, billTotals(overLine, null, true), settings, true)).toBe(true)
    expect(needsOwnerApproval(overLine, billTotals(overLine, null, true), settings, false)).toBe(false)
    const atCap = [{ ...base[0], price: 40_000 }]
    expect(needsOwnerApproval(atCap, billTotals(atCap, null, true), settings, true)).toBe(false)
    const overBill = billTotals(base, { type: 'PERCENT', value: 11 }, true)
    expect(needsOwnerApproval(base, overBill, settings, true)).toBe(true)
  })
})

describe('returnValue', () => {
  const receipt = {
    subtotal: 125_000,
    total: 112_500,
    items: [
      { id: 1, price: 50_000, qty: 2, returnedQty: 0 },
      { id: 2, price: 25_000, qty: 1, returnedQty: 0 },
    ],
    returns: [],
  } as unknown as Receipt

  it('refunds each line its share after the bill discount', () => {
    expect(returnValue(receipt, [{ orderItemId: 1, qty: 1, condition: 'RESTOCK' }])).toBe(45_000)
  })

  it('refunds exactly what is left when everything comes back', () => {
    const picks = [
      { orderItemId: 1, qty: 2, condition: 'RESTOCK' as const },
      { orderItemId: 2, qty: 1, condition: 'RESTOCK' as const },
    ]
    expect(returnValue(receipt, picks)).toBe(112_500)
    expect(returnValue(receipt, [])).toBe(0)
  })
})

describe('exchangeSplit', () => {
  it('takes the return value off the new items: the customer pays the net', () => {
    expect(exchangeSplit(250_000, 119_000)).toEqual({ credit: 119_000, due: 131_000, refund: 0 })
  })

  it('refunds the difference when the return is worth more than the new items', () => {
    expect(exchangeSplit(30_000, 50_000)).toEqual({ credit: 30_000, due: 0, refund: 20_000 })
    expect(exchangeSplit(0, 50_000)).toEqual({ credit: 0, due: 0, refund: 50_000 })
  })

  it('leaves a plain sale alone', () => {
    expect(exchangeSplit(250_000, null)).toEqual({ credit: 0, due: 250_000, refund: 0 })
  })
})

describe('receiptTotalRows', () => {
  const base = { subtotal: 260_000, discount: 10_000, roundOff: 0, total: 250_000, exchangeCredit: 0, exchangedFrom: null }
  const rows = (over: Partial<Receipt>) => receiptTotalRows({ ...base, ...over } as unknown as Receipt)

  it('ends a plain bill at Total, as before', () => {
    expect(rows({})).toEqual([
      { label: 'Subtotal', value: formatPaise(260_000) },
      { label: 'Discount', value: `−${formatPaise(10_000)}` },
      { label: 'Total', value: formatPaise(250_000), strong: true },
    ])
  })

  it('reads new items, less the return value, then the amount to pay on an exchange', () => {
    expect(rows({ exchangeCredit: 119_000, exchangedFrom: 'R-0007' })).toEqual([
      { label: 'Subtotal', value: formatPaise(260_000) },
      { label: 'Discount', value: `−${formatPaise(10_000)}` },
      { label: 'Total of new items', value: formatPaise(250_000) },
      { label: 'Less: Return value (R-0007)', value: `−${formatPaise(119_000)}` },
      { label: 'Total amount to pay', value: formatPaise(131_000), strong: true },
    ])
  })

  it('shows nothing to pay when the return covered the whole bill', () => {
    expect(rows({ exchangeCredit: 250_000 }).slice(-2)).toEqual([
      { label: 'Less: Return value', value: `−${formatPaise(250_000)}` },
      { label: 'Total amount to pay', value: formatPaise(0), strong: true },
    ])
  })
})

describe('settle', () => {
  it('gives change on cash and blocks short cash', () => {
    expect(settle({ ...emptyPay(), tendered: 50_000 }, 41_500)).toMatchObject({
      payments: [{ method: 'CASH', amount: 41_500 }],
      cashTendered: 50_000,
      change: 8_500,
      problem: null,
    })
    expect(settle({ ...emptyPay(), tendered: 40_000 }, 41_500).problem).not.toBeNull()
    expect(settle(emptyPay(), 41_500)).toMatchObject({ cashTendered: 41_500, change: 0 })
  })

  it('records the UPI reference and needs no cash', () => {
    const s = settle({ ...emptyPay(), mode: 'UPI', refs: { UPI: ' 1234 ', CARD: '' } }, 10_000)
    expect(s.payments).toEqual([{ method: 'UPI', amount: 10_000, reference: '1234' }])
    expect(s.cashTendered).toBeUndefined()
  })

  it('requires split parts to add up exactly and gives change on the cash part', () => {
    const pay = { ...emptyPay(), mode: 'SPLIT' as const, split: { CASH: 20_000, UPI: 30_000, CARD: 0 }, tendered: 50_000 }
    expect(settle(pay, 50_000)).toMatchObject({ remaining: 0, change: 30_000, problem: null, cashTendered: 50_000 })
    expect(settle(pay, 60_000)).toMatchObject({ remaining: 10_000 })
    expect(settle(pay, 60_000).problem).not.toBeNull()
  })

  it('needs no payment when an exchange covers the bill', () => {
    expect(settle(emptyPay(), 0)).toMatchObject({ payments: [], problem: null })
  })
})
