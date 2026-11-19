import { describe, expect, it } from 'vitest'
import { blankNewSize, fillSkus, lineFigures, newProductReceive, parseQty, restockReceive, restockRows } from './addProducts.ts'
import { toForm } from './productForm.ts'
import type { Product } from './products.ts'

const product = {
  id: 9,
  name: 'Cotton Jabla Set',
  variants: [
    { id: 1, sku: 'COTJABSET-03M', label: '0-3M', mrp: 35_000, price: 30_000, isActive: true },
    { id: 2, sku: 'J-36', label: '3-6M', mrp: 45_000, price: 40_000, isActive: true },
    { id: 3, sku: 'J-OLD', label: 'Old', mrp: 1_000, price: 1_000, isActive: false },
  ],
} as unknown as Product

describe('add products from a bill', () => {
  it('reads whole quantities only', () => {
    expect([parseQty(''), parseQty(' 4 '), parseQty('2.5'), parseQty('-1'), parseQty('x')]).toEqual([0, 4, null, null, null])
  })

  it('turns a read line into form text', () => {
    expect(lineFigures({ qty: 12, unitCost: 15_050, mrp: 35_000, sellingPrice: null })).toEqual({ qty: '12', cost: '150.5', mrp: '350', price: '' })
  })

  it('suggests unique SKUs only for sizes left empty', () => {
    const rows = fillSkus('Cotton Jabla Set', [{ sku: '', label: '0-3M' }, { sku: 'MINE', label: '3-6M' }, { sku: '', label: '0-3M' }], ['COTJABSET-03M'])
    expect(rows.map((r) => r.sku)).toEqual(['COTJABSET-03M-2', 'MINE', 'COTJABSET-03M-3'])
  })

  it('builds a new product with received sizes, defaulting the purchase cost to the unit cost', () => {
    const form = toForm()
    const [a] = form.variants
    const b = { ...a, rowKey: 'b', label: '3-6M', mrp: '520', price: '470', sku: 'S2' }
    const full = { ...form, name: 'Muslin Romper', category: '4', variants: [{ ...a, label: '0-3M', mrp: '500', price: '450' }, b] }
    const out = newProductReceive(full, { [a.rowKey]: { qty: '4', cost: '200', billLine: 2 }, b: { qty: '', cost: '', billLine: null } })
    expect(out).toMatchObject({
      product: { name: 'Muslin Romper', categoryId: 4, variants: [{ sku: 'MUSROM-03M', mrp: 50_000, price: 45_000, costPrice: 20_000 }, { sku: 'S2', costPrice: null }] },
      newSizes: [{ sku: 'MUSROM-03M', qty: 4, unitCost: 20_000, billLine: 2 }],
    })
    expect(newProductReceive(full, {})).toBe('Enter the quantity received for at least one size.')
    expect(newProductReceive({ ...full, category: '' }, { [a.rowKey]: { qty: '1', cost: '', billLine: null } })).toBe('Choose a category.')
    expect(newProductReceive(full, { [a.rowKey]: { qty: '1.5', cost: '', billLine: null } })).toBe('Size 1: enter the quantity received as a whole number.')
  })

  it('restocks active sizes, updates prices only when ticked, and adds new sizes', () => {
    const rows = restockRows(product)
    expect(rows.map((r) => [r.variantId, r.mrp, r.price])).toEqual([[1, '350', '300'], [2, '450', '400']])
    const filled = [{ ...rows[0], qty: '5', cost: '155', mrp: '410', price: '360', updateMrp: true, updatePrice: true, billLine: 1 }, rows[1]]
    const extra = { ...blankNewSize(), label: '0-3M', mrp: '500', price: '450', qty: '3', cost: '210' }
    expect(restockReceive(product, filled, [extra])).toMatchObject({
      productId: 9,
      sizes: [
        { variantId: 1, qty: 5, unitCost: 15_500, mrp: 41_000, sellingPrice: 36_000, updateMrp: true, updatePrice: true, billLine: 1 },
        { newSize: { sku: 'COTJABSET-03M-2', label: '0-3M', mrp: 50_000, price: 45_000, costPrice: 21_000, sortOrder: 3 }, qty: 3, unitCost: 21_000 },
      ],
    })
    expect(restockReceive(product, rows, [])).toBe('Enter the quantity received for at least one size.')
    expect(restockReceive(product, [{ ...rows[0], qty: '1', price: '400', updatePrice: true }], [])).toBe('0-3M: selling price cannot be above MRP.')
    expect(restockReceive(product, [{ ...rows[0], qty: '1', mrp: '', updateMrp: true }], [])).toBe('0-3M: enter the new MRP in rupees.')
    expect(restockReceive(product, rows, [{ ...extra, qty: '' }])).toBe('New size 1: enter the quantity received.')
  })
})
