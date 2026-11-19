import { request } from './api.ts'
import { parseRupees } from './format.ts'
import type { AgeBand, Product, ProductInput } from './products.ts'
import { toInput, type FormState } from './productForm.ts'

/** Add product (from Products): the received quantities next to the product form, and the API body they become. */

const rupees = (paise: number) => String(paise / 100)

/** A SKU to offer when the box is left empty: the first letters of the name's words and the size, e.g. COTJABSET-03M. */
export function suggestSku(name: string, label: string): string {
  const words = name.toUpperCase().match(/[A-Z0-9]+/g) ?? []
  const base = words.slice(0, 3).map((w) => w.slice(0, 3)).join('')
  const size = (label.toUpperCase().match(/[A-Z0-9]+/g) ?? []).join('').slice(0, 8)
  return [base || 'ITEM', size].filter(Boolean).join('-').slice(0, 64)
}

/** What came in of one size, as typed. */
export type Receipt = { qty: string; cost: string }
export const blankReceipt = (): Receipt => ({ qty: '', cost: '' })

/** A whole number of pieces (empty = 0), or null when it is not one. */
export function parseQty(text: string): number | null {
  const t = text.trim()
  if (!t) return 0
  const n = Number(t)
  return Number.isInteger(n) && n >= 0 && n <= 100_000 ? n : null
}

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

type Target = { locationId: number; billId?: number }
type ReceiveSize = { qty: number; unitCost: number | null }
export type ReceiveInput = Target &
  (
    | { product: ProductInput; newSizes: (ReceiveSize & { sku: string })[] }
    | {
        productId: number
        sizes: (ReceiveSize & {
          variantId?: number
          newSize?: ProductInput['variants'][number]
          mrp: number | null
          sellingPrice: number | null
          updateMrp: boolean
          updatePrice: boolean
        })[]
      }
  )

/** One size put in stock; `movementId` is what Undo takes. */
export type ReceivedEntry = { movementId: number; variantId: number; label: string; qty: number }
export type ReceiveResult = {
  productId: number
  created: boolean
  location: { id: number; name: string }
  billId: number | null
  entries: ReceivedEntry[]
  units: number
}

export const receiveStock = async (input: ReceiveInput) => (await request<{ result: ReceiveResult }>('POST', '/store-products/receive', input)).result
export const undoReceipt = (movementId: number) =>
  request<{ result: { movementId: number; productId: number; billLineRemoved: boolean } }>('POST', `/store-products/receive/${movementId}/undo`)

/** Print labels for these sizes with these counts (the labels page reads ?variants= and ?qty=). */
export const labelsLink = (entries: Pick<ReceivedEntry, 'variantId' | 'qty'>[]) => {
  const qty = new Map<number, number>()
  for (const e of entries) qty.set(e.variantId, (qty.get(e.variantId) ?? 0) + e.qty)
  return `/labels?variants=${[...qty.keys()].join(',')}&qty=${[...qty.values()].join(',')}`
}

/** New product: the store product body (same checks as the product page) plus what came in per size. */
export function newProductReceive(form: FormState, receipts: Record<string, Receipt>, withCost: boolean): Omit<Extract<ReceiveInput, { product: ProductInput }>, keyof Target> | string {
  // A size's purchase price defaults to the unit cost typed for it.
  const variants = fillSkus(form.name, form.variants.map((v) => ({ ...v, cost: v.cost.trim() || (receipts[v.rowKey]?.cost.trim() ?? '') })))
  const product = toInput({ ...form, variants }, withCost)
  if (typeof product === 'string') return product
  const newSizes = []
  for (const [i, v] of variants.entries()) {
    const r = receipts[v.rowKey] ?? blankReceipt()
    const qty = parseQty(r.qty)
    if (qty === null) return `Size ${i + 1}: enter the quantity received as a whole number.`
    const unitCost = withCost && r.cost.trim() ? parseRupees(r.cost) : null
    if (withCost && r.cost.trim() && unitCost === null) return `Size ${i + 1}: enter the unit cost in rupees, or leave it empty.`
    if (qty > 0) newSizes.push({ sku: v.sku.trim(), qty, unitCost })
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
}

export const restockRows = (product: Product): RestockRow[] =>
  product.variants
    .filter((v) => v.isActive)
    .map((v) => ({ variantId: v.id, label: v.label, sku: v.sku, qty: '', cost: '', mrp: rupees(v.mrp), price: rupees(v.price), updateMrp: false, updatePrice: false }))

export const blankNewSize = (): NewSizeRow => ({ rowKey: crypto.randomUUID(), label: '', ageBand: '', sku: '', barcode: '', mrp: '', price: '', qty: '', cost: '' })

/** Existing product: the sizes with a quantity, plus new sizes. Unit costs are sent only by those who may see costs. */
export function restockReceive(
  product: Product,
  rows: RestockRow[],
  added: NewSizeRow[],
  withCost: boolean,
): Omit<Extract<ReceiveInput, { productId: number }>, keyof Target> | string {
  const sizes: Extract<ReceiveInput, { productId: number }>['sizes'] = []
  const costOf = (text: string) => (withCost && text.trim() ? parseRupees(text) : null)
  const badCost = (text: string) => withCost && text.trim() !== '' && parseRupees(text) === null
  for (const r of rows) {
    const qty = parseQty(r.qty)
    if (qty === null) return `${r.label}: enter the quantity received as a whole number.`
    if (qty === 0) continue
    if (badCost(r.cost)) return `${r.label}: enter the unit cost in rupees, or leave it empty.`
    const mrp = r.mrp.trim() ? parseRupees(r.mrp) : null
    const price = r.price.trim() ? parseRupees(r.price) : null
    if (r.updateMrp && mrp === null) return `${r.label}: enter the new MRP in rupees.`
    if (r.updatePrice && price === null) return `${r.label}: enter the new selling price in rupees.`
    const current = product.variants.find((v) => v.id === r.variantId)
    const finalMrp = r.updateMrp ? mrp : (current?.mrp ?? null)
    const finalPrice = r.updatePrice ? price : (current?.price ?? null)
    if (finalMrp !== null && finalPrice !== null && finalPrice > finalMrp) return `${r.label}: selling price cannot be above MRP.`
    sizes.push({ variantId: r.variantId, qty, unitCost: costOf(r.cost), mrp, sellingPrice: price, updateMrp: r.updateMrp, updatePrice: r.updatePrice })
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
    if (badCost(n.cost)) return `${row}: enter the unit cost in rupees, or leave it empty.`
    const unitCost = costOf(n.cost)
    sizes.push({
      newSize: {
        sku: n.sku.trim(),
        label: n.label.trim(),
        ageBand: n.ageBand || null,
        mrp,
        price,
        barcode: n.barcode.trim() || null,
        ...(withCost ? { costPrice: unitCost } : {}),
        isActive: true,
        sortOrder: product.variants.length + i,
      },
      qty,
      unitCost,
      mrp: null,
      sellingPrice: null,
      updateMrp: false,
      updatePrice: false,
    })
  }
  if (!sizes.length) return 'Enter the quantity received for at least one size.'
  return { productId: product.id, sizes }
}
