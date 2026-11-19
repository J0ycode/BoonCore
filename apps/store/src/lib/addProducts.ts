import { parseRupees } from './format.ts'
import type { AgeBand, Product } from './products.ts'
import { toInput, type FormState } from './productForm.ts'
import { suggestSku, type BillItem, type ReceiveInput } from './purchases.ts'

/** "Add products" on a purchase bill: the received quantities next to the product form, and the API body they become. */

const rupees = (paise: number | null) => (paise === null ? '' : String(paise / 100))

/** What came in of one size on this bill, as typed. `billLine` ties it to a line read from the bill. */
export type Receipt = { qty: string; cost: string; billLine: number | null }
export const blankReceipt = (): Receipt => ({ qty: '', cost: '', billLine: null })

/** A whole number of pieces (empty = 0), or null when it is not one. */
export function parseQty(text: string): number | null {
  const t = text.trim()
  if (!t) return 0
  const n = Number(t)
  return Number.isInteger(n) && n >= 0 && n <= 100_000 ? n : null
}

/** The bill's figures for a read line, as form text. */
export const lineFigures = (item: Pick<BillItem, 'qty' | 'unitCost' | 'mrp' | 'sellingPrice'>) => ({
  qty: String(item.qty),
  cost: rupees(item.unitCost),
  mrp: rupees(item.mrp),
  price: rupees(item.sellingPrice),
})

/** Gives each size without a SKU a suggested one, kept unique against `taken` and the other sizes. */
export function fillSkus<T extends { sku: string; label: string }>(name: string, rows: T[], taken: string[] = []): T[] {
  const used = new Set([...taken, ...rows.map((r) => r.sku.trim())].filter(Boolean).map((s) => s.toUpperCase()))
  return rows.map((r) => {
    if (r.sku.trim()) return r
    const base = suggestSku(name, r.label)
    let sku = base
    for (let n = 2; used.has(sku.toUpperCase()); n++) sku = `${base}-${n}`
    used.add(sku.toUpperCase())
    return { ...r, sku }
  })
}

/** New product: the store product body (same checks as the product page) plus what came in per size. */
export function newProductReceive(form: FormState, receipts: Record<string, Receipt>): ReceiveInput | string {
  // A size's purchase price defaults to this bill's unit cost.
  const variants = fillSkus(form.name, form.variants.map((v) => ({ ...v, cost: v.cost.trim() || (receipts[v.rowKey]?.cost.trim() ?? '') })))
  const product = toInput({ ...form, variants }, true)
  if (typeof product === 'string') return product
  const newSizes = []
  for (const [i, v] of variants.entries()) {
    const r = receipts[v.rowKey] ?? blankReceipt()
    const qty = parseQty(r.qty)
    if (qty === null) return `Size ${i + 1}: enter the quantity received as a whole number.`
    const unitCost = r.cost.trim() ? parseRupees(r.cost) : null
    if (r.cost.trim() && unitCost === null) return `Size ${i + 1}: enter the unit cost in rupees, or leave it empty.`
    if (qty > 0) newSizes.push({ sku: v.sku.trim(), qty, unitCost, billLine: r.billLine })
  }
  if (!newSizes.length) return 'Enter the quantity received for at least one size.'
  return { product, newSizes }
}

/** One existing size: what came in, and whether to change its MRP / selling price to the typed ones. */
export type RestockRow = {
  variantId: number
  label: string
  sku: string
  qty: string
  cost: string
  mrp: string
  price: string
  updateMrp: boolean
  updatePrice: boolean
  billLine: number | null
}

/** A size added to the existing product now. */
export type NewSizeRow = {
  rowKey: string
  label: string
  ageBand: AgeBand | ''
  sku: string
  barcode: string
  mrp: string
  price: string
  qty: string
  cost: string
  billLine: number | null
}

export const restockRows = (product: Product): RestockRow[] =>
  product.variants
    .filter((v) => v.isActive)
    .map((v) => ({ variantId: v.id, label: v.label, sku: v.sku, qty: '', cost: '', mrp: rupees(v.mrp), price: rupees(v.price), updateMrp: false, updatePrice: false, billLine: null }))

export const blankNewSize = (): NewSizeRow => ({ rowKey: crypto.randomUUID(), label: '', ageBand: '', sku: '', barcode: '', mrp: '', price: '', qty: '', cost: '', billLine: null })

/** Existing product: the sizes with a quantity, plus new sizes. */
export function restockReceive(product: Product, rows: RestockRow[], added: NewSizeRow[]): ReceiveInput | string {
  const sizes: Extract<ReceiveInput, { productId: number }>['sizes'] = []
  for (const r of rows) {
    const qty = parseQty(r.qty)
    if (qty === null) return `${r.label}: enter the quantity received as a whole number.`
    if (qty === 0) continue
    const unitCost = r.cost.trim() ? parseRupees(r.cost) : null
    if (r.cost.trim() && unitCost === null) return `${r.label}: enter the unit cost in rupees, or leave it empty.`
    const mrp = r.mrp.trim() ? parseRupees(r.mrp) : null
    const price = r.price.trim() ? parseRupees(r.price) : null
    if (r.updateMrp && mrp === null) return `${r.label}: enter the new MRP in rupees.`
    if (r.updatePrice && price === null) return `${r.label}: enter the new selling price in rupees.`
    const current = product.variants.find((v) => v.id === r.variantId)
    const finalMrp = r.updateMrp ? mrp : (current?.mrp ?? null)
    const finalPrice = r.updatePrice ? price : (current?.price ?? null)
    if (finalMrp !== null && finalPrice !== null && finalPrice > finalMrp) return `${r.label}: selling price cannot be above MRP.`
    sizes.push({ variantId: r.variantId, qty, unitCost, mrp, sellingPrice: price, updateMrp: r.updateMrp, updatePrice: r.updatePrice, billLine: r.billLine })
  }
  const named = fillSkus(product.name, added, product.variants.map((v) => v.sku))
  for (const [i, n] of named.entries()) {
    const row = `New size ${i + 1}`
    if (!n.label.trim()) return `${row}: enter a size label.`
    const mrp = parseRupees(n.mrp)
    const price = parseRupees(n.price)
    if (mrp === null || price === null) return `${row}: enter MRP and price in rupees, e.g. 799 or 799.50.`
    if (price > mrp) return `${row}: price cannot be above MRP.`
    const qty = parseQty(n.qty)
    if (!qty) return `${row}: enter the quantity received.`
    const unitCost = n.cost.trim() ? parseRupees(n.cost) : null
    if (n.cost.trim() && unitCost === null) return `${row}: enter the unit cost in rupees, or leave it empty.`
    sizes.push({
      newSize: {
        sku: n.sku.trim(),
        label: n.label.trim(),
        ageBand: n.ageBand || null,
        mrp,
        price,
        barcode: n.barcode.trim() || null,
        costPrice: unitCost,
        isActive: true,
        sortOrder: product.variants.length + i,
      },
      qty,
      unitCost,
      mrp: null,
      sellingPrice: null,
      updateMrp: false,
      updatePrice: false,
      billLine: n.billLine,
    })
  }
  if (!sizes.length) return 'Enter the quantity received for at least one size.'
  return { productId: product.id, sizes }
}
