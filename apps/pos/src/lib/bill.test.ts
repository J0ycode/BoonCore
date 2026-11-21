import { describe, expect, it } from 'vitest'
import {
  addHit,
  DAMAGED_REFUND_LABEL,
  billDiscountGiven,
  billTotals,
  discountLeft,
  maxCredits,
  emptyPay,
  exchangeRows,
  exchangeShortfall,
  exchangeSplit,
  itemSaving,
  lineSaving,
  needsOwnerApproval,
  priceAdjustable,
  priceInRange,
  receiptSavings,
  receiptTotalRows,
  returnBreakdown,
  returnRows,
  roundOffFor,
  settle,
  shortfallMessage,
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

const settings = { maxLineDiscountPct: 5, maxBillDiscountPct: 10, roundOff: true }

describe('bill math', () => {
  it('merges repeated scans into one line', () => {
    const one = addHit([], hit())
    const two = addHit(one.lines, hit())
    expect(two.lines).toHaveLength(1)
    expect(two.lines[0].qty).toBe(2)
    expect(two.index).toBe(0)
  })

  it('starts a line at MRP, or at the selling price when there is no MRP above it', () => {
    expect(addHit([], hit()).lines[0]).toMatchObject({ price: 60_000, listPrice: 50_000, mrp: 60_000 })
    const noMrp = addHit([], hit({ price: 30_000, mrp: 30_000 })).lines[0]
    expect(noMrp.price).toBe(30_000)
    expect(priceAdjustable(noMrp)).toBe(false)
    // MRP below the selling price is bad data: still fixed at the selling price.
    expect(addHit([], hit({ price: 30_000, mrp: 0 })).lines[0].price).toBe(30_000)
  })

  it('keeps the price between the selling price and MRP', () => {
    const l = addHit([], hit()).lines[0]
    expect([49_999, 50_000, 55_000, 60_000, 60_001].map((p) => priceInRange(l, p))).toEqual([false, true, true, true, false])
    const noMrp = addHit([], hit({ price: 30_000, mrp: 30_000 })).lines[0]
    expect([29_999, 30_000, 30_001].map((p) => priceInRange(noMrp, p))).toEqual([false, true, false])
  })

  it('totals the discount on items off MRP, bill discount, savings and round-off', () => {
    const lines: BillLine[] = [
      { ...addHit([], hit()).lines[0], qty: 2, price: 55_000 },
      { ...addHit([], hit({ variantId: 2, price: 29_950, mrp: 29_950 })).lines[0] },
    ]
    expect(lineSaving(lines[0])).toBe(10_000)
    const t = billTotals(lines, { type: 'PERCENT', value: 10 }, true)
    expect(t).toMatchObject({ itemCount: 2, totalQty: 3, mrpTotal: 149_950, itemSavings: 10_000 })
    expect(t.subtotal).toBe(139_950)
    expect(t.billDiscount).toBe(13_995)
    expect(t.totalSavings).toBe(23_995)
    // 125,955 paise rounds to 126,000.
    expect(t.roundOff).toBe(45)
    expect(t.total).toBe(126_000)
    expect(billTotals(lines, { type: 'PERCENT', value: 10 }, false)).toMatchObject({ roundOff: 0, total: 125_955 })
  })

  it('rounds 50 paise up and 49 down', () => {
    expect(roundOffFor(29_950, true)).toBe(50)
    expect(roundOffFor(29_949, true)).toBe(-49)
    expect(roundOffFor(30_000, true)).toBe(0)
  })

  it('flags a flat discount bigger than the bill instead of going negative', () => {
    const t = billTotals(addHit([], hit()).lines, { type: 'FLAT', value: 70_000 }, true)
    expect(t).toMatchObject({ discountTooBig: true, billDiscount: 0, total: 60_000 })
  })

  it('asks for approval only for capped staff beyond the bill limit; line prices never need it', () => {
    const atFloor = [{ ...addHit([], hit()).lines[0], price: 50_000 }]
    expect(needsOwnerApproval(billTotals(atFloor, null, true), settings, true)).toBe(false)
    const overBill = billTotals(atFloor, { type: 'PERCENT', value: 11 }, true)
    expect(needsOwnerApproval(overBill, settings, true)).toBe(true)
    expect(needsOwnerApproval(overBill, settings, false)).toBe(false)
    expect(needsOwnerApproval(billTotals(atFloor, { type: 'PERCENT', value: 10 }, true), settings, true)).toBe(false)
  })
})

describe('returnBreakdown', () => {
  // Bill: 2 x 500 (MRP 550, so 50 off MRP each) + 1 x 250, bill discount 125. Discount given: 100 + 125 = 225.
  const receipt = {
    subtotal: 125_000,
    discount: 12_500,
    total: 112_500,
    items: [
      { id: 1, price: 50_000, lineDiscount: 5_000, qty: 2, returnedQty: 0 },
      { id: 2, price: 25_000, lineDiscount: 0, qty: 1, returnedQty: 0 },
    ],
    returns: [],
  } as unknown as Receipt
  const one = [{ orderItemId: 1, qty: 1, condition: 'RESTOCK' as const }]

  it('credits the price before discounts and takes back nothing by default', () => {
    expect(returnBreakdown(receipt, one)).toEqual({ value: 55_000, takenBack: 0, roundOff: 0, net: 55_000 })
    expect(returnBreakdown(receipt, []).net).toBe(0)
  })

  it('takes back the amount the cashier chose', () => {
    expect(returnBreakdown(receipt, one, 4_000)).toEqual({ value: 55_000, takenBack: 4_000, roundOff: 0, net: 51_000 })
  })

  it('never refunds more than is left of the paid amount', () => {
    const late = { ...receipt, returns: [{ refundAmount: 70_000, discountTakenBack: 0 }] } as unknown as Receipt
    expect(returnBreakdown(late, one, 1_000)).toEqual({ value: 55_000, takenBack: 12_500, roundOff: 0, net: 42_500 })
  })

  it('refunds exactly what is left when everything comes back', () => {
    const picks = [
      { orderItemId: 1, qty: 2, condition: 'RESTOCK' as const },
      { orderItemId: 2, qty: 1, condition: 'RESTOCK' as const },
    ]
    expect(returnBreakdown(receipt, picks, 22_500)).toEqual({ value: 135_000, takenBack: 22_500, roundOff: 0, net: 112_500 })
    expect(returnBreakdown(receipt, picks, 10_000)).toEqual({ value: 135_000, takenBack: 22_500, roundOff: 0, net: 112_500 })
    const odd = { ...receipt, total: 112_550 } as unknown as Receipt
    expect(returnBreakdown(odd, picks, 22_500)).toEqual({ value: 135_000, takenBack: 22_500, roundOff: 50, net: 112_550 })
  })
})

describe('discountLeft', () => {
  // 4 items, 400, 40 discount on the bill.
  const receipt = {
    discount: 4_000,
    total: 36_000,
    items: [{ id: 1, price: 10_000, lineDiscount: 0, qty: 4, returnedQty: 0 }],
    returns: [],
  } as unknown as Receipt

  it('is the line discounts plus the bill discount, less what earlier returns took back', () => {
    const lined = { ...receipt, items: [{ ...receipt.items[0], lineDiscount: 500 }] } as unknown as Receipt
    expect(billDiscountGiven(lined)).toBe(6_000)
    expect(discountLeft(receipt)).toBe(4_000)
    const after = { ...receipt, returns: [{ refundAmount: 9_000, discountTakenBack: 1_000 }] } as unknown as Receipt
    expect(discountLeft(after)).toBe(3_000)
  })

  it('never goes below zero', () => {
    const over = { ...receipt, returns: [{ refundAmount: 0, discountTakenBack: 5_000 }] } as unknown as Receipt
    expect(discountLeft(over)).toBe(0)
  })

  it('counts Boon Credits used on the bill as discount given, as the API does', () => {
    const withCredits = { ...receipt, creditDiscount: 2_500, total: 33_500 } as unknown as Receipt
    expect(billDiscountGiven(withCredits)).toBe(6_500)
    expect(discountLeft(withCredits)).toBe(6_500)
    const net = returnBreakdown(withCredits, [{ orderItemId: 1, qty: 4, condition: 'RESTOCK' }], 6_500)
    expect(net).toMatchObject({ value: 40_000, takenBack: 6_500, roundOff: 0, net: 33_500 })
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

describe('exchangeShortfall (returns are exchange only)', () => {
  it('blocks new items worth less than the net return, with the amount still to add', () => {
    expect(exchangeShortfall(30_000, 50_000, false)).toBe(20_000)
    expect(exchangeShortfall(0, 50_000, false)).toBe(50_000)
    expect(shortfallMessage(20_000)).toBe(`No refunds — add items worth at least ${formatPaise(20_000)} more`)
  })

  it('lets equal or larger new bills through: equal amounts leave ₹0 to pay', () => {
    expect(exchangeShortfall(50_000, 50_000, false)).toBe(0)
    expect(exchangeSplit(50_000, 50_000)).toEqual({ credit: 50_000, due: 0, refund: 0 })
    expect(exchangeShortfall(80_000, 50_000, false)).toBe(0)
  })

  it('never blocks a damaged-when-bought return (the rest is a cash refund) or a plain sale', () => {
    expect(exchangeShortfall(0, 50_000, true)).toBe(0)
    expect(exchangeShortfall(30_000, null, false)).toBe(0)
  })

  it('reads ₹0 to pay, not a refund, on the till when refunds are not allowed', () => {
    const ret = { value: 50_000, takenBack: 0, roundOff: 0, net: 50_000 }
    expect(exchangeRows(30_000, ret, null, null).at(-1)).toEqual({ label: 'Total amount to pay', value: formatPaise(0), strong: true })
    expect(exchangeRows(30_000, ret, null, DAMAGED_REFUND_LABEL).at(-1)).toEqual({
      label: 'Damaged item — cash refund',
      value: formatPaise(20_000),
      strong: true,
    })
  })
})

describe('receiptTotalRows', () => {
  const base = { items: [], subtotal: 260_000, discount: 10_000, roundOff: 0, total: 250_000, exchangeCredit: 0, exchangedFrom: null }
  const saved = (paise: number) => ({ label: 'You saved', value: formatPaise(paise), strong: true })
  const rows = (over: Partial<Receipt>) => receiptTotalRows({ ...base, ...over } as unknown as Receipt)

  it('ends a plain bill at Total, then what the customer saved', () => {
    expect(rows({})).toEqual([
      { label: 'Subtotal', value: formatPaise(260_000) },
      { label: 'Bill discount', value: `−${formatPaise(10_000)}` },
      { label: 'Total', value: formatPaise(250_000), strong: true },
      saved(10_000),
    ])
    expect(rows({ discount: 0, total: 260_000 }).at(-1)).toEqual({ label: 'Total', value: formatPaise(260_000), strong: true })
  })

  it('shows the discount on items off MRP below a subtotal at MRP, then the bill discount and the total saved', () => {
    // 2 x MRP 1,000 sold at 950, 1 x 400 with no MRP above its price; old bills work too, as MRP is stored per item.
    const items = [
      { id: 1, price: 95_000, mrp: 100_000, qty: 2 },
      { id: 2, price: 40_000, mrp: 40_000, qty: 1 },
    ]
    const r = { ...base, items, subtotal: 230_000, discount: 5_000, total: 225_000 } as unknown as Receipt
    expect(itemSaving(r.items[0])).toEqual({ unit: 5_000, total: 10_000 })
    expect(itemSaving(r.items[1])).toEqual({ unit: 0, total: 0 })
    expect(receiptSavings(r)).toEqual({ itemSavings: 10_000, totalSavings: 15_000 })
    expect(receiptTotalRows(r)).toEqual([
      { label: 'Subtotal (at MRP)', value: formatPaise(240_000) },
      { label: 'Discount on items (off MRP)', value: `−${formatPaise(10_000)}` },
      { label: 'Bill discount', value: `−${formatPaise(5_000)}` },
      { label: 'Total', value: formatPaise(225_000), strong: true },
      saved(15_000),
    ])
  })

  it('reads new items, less the return value, add the discount taken back, then the amount to pay', () => {
    const exchangeReturn = { returnValue: 130_000, discountTakenBack: 11_000, roundOff: 0, netReturn: 119_000 }
    expect(rows({ exchangeCredit: 119_000, exchangedFrom: 'R-0007', exchangeReturn })).toEqual([
      { label: 'Subtotal', value: formatPaise(260_000) },
      { label: 'Bill discount', value: `−${formatPaise(10_000)}` },
      { label: 'Total of new items', value: formatPaise(250_000) },
      { label: 'Less: Return value (R-0007)', value: `−${formatPaise(130_000)}` },
      { label: 'Add: Discount taken back on returned items', value: `+${formatPaise(11_000)}` },
      { label: 'Total amount to pay', value: formatPaise(131_000), strong: true },
      saved(10_000),
    ])
  })

  it('old bills: still ends at the refund when the return was worth more than the new items', () => {
    const exchangeReturn = { returnValue: 300_000, discountTakenBack: 30_000, roundOff: 0, netReturn: 270_000 }
    expect(rows({ exchangeCredit: 250_000, exchangeReturn }).slice(-4, -1)).toEqual([
      { label: 'Less: Return value', value: `−${formatPaise(300_000)}` },
      { label: 'Add: Discount taken back on returned items', value: `+${formatPaise(30_000)}` },
      { label: 'Refund to customer', value: formatPaise(20_000), strong: true },
    ])
  })

  it('names a damaged-when-bought cash refund on the bill', () => {
    const exchangeReturn = { returnValue: 300_000, discountTakenBack: 30_000, roundOff: 0, netReturn: 270_000, damagedRefund: 20_000 }
    expect(rows({ exchangeCredit: 250_000, exchangeReturn }).at(-2)).toEqual({
      label: 'Damaged item — cash refund',
      value: formatPaise(20_000),
      strong: true,
    })
  })

  it('shows nothing to pay when the return covered the whole bill', () => {
    expect(rows({ exchangeCredit: 250_000 }).slice(-3, -1)).toEqual([
      { label: 'Less: Return value', value: `−${formatPaise(250_000)}` },
      { label: 'Total amount to pay', value: formatPaise(0), strong: true },
    ])
  })
})

describe('returnRows', () => {
  const ret = { refundAmount: 54_000, returnValue: 60_000, discountTakenBack: 6_000, roundOff: 0, exchangeAmount: 0 }
  const heading = 'Return POSR-000001 · Cash'

  it('reads the return value, less the discount taken back, then the refund', () => {
    expect(returnRows(ret as Receipt['returns'][number], heading)).toEqual([
      { label: heading, value: '' },
      { label: 'Return value', value: formatPaise(60_000) },
      { label: 'Less: Discount taken back', value: `−${formatPaise(6_000)}` },
      { label: 'Refund amount', value: `−${formatPaise(54_000)}`, strong: true },
    ])
  })

  it('names a damaged-when-bought refund; old refunds keep their label', () => {
    const damaged = { ...ret, damaged: true } as Receipt['returns'][number]
    expect(returnRows(damaged, heading).at(-1)).toEqual({ label: 'Damaged item — cash refund', value: `−${formatPaise(54_000)}`, strong: true })
  })

  it('keeps one line for a return with no discount to take back', () => {
    const plain = { ...ret, returnValue: 54_000, discountTakenBack: 0 } as Receipt['returns'][number]
    expect(returnRows(plain, heading)).toEqual([{ label: heading, value: `−${formatPaise(54_000)}` }])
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

describe('Boon Credits at the till', () => {
  it('allows credits only on Rs 2000+ bills, up to the balance and the bill', () => {
    expect(maxCredits(50, 199_999)).toBe(0)
    expect(maxCredits(50, 200_000)).toBe(50)
    expect(maxCredits(1_000, 200_000)).toBe(400)
  })

  it('takes credits off before round-off', () => {
    const lines: BillLine[] = [{ ...addHit([], hit({ price: 200_040, mrp: 200_040 })).lines[0] }]
    expect(billTotals(lines, null, true, 2_000)).toMatchObject({ creditDiscount: 2_000, roundOff: -40, total: 198_000 })
  })
})
