import { parseRupees } from './format.ts'
import { DEFAULT_RESERVE, type AgeBand, type Gender, type Product, type ProductInput } from './products.ts'

/** The store product form (product page and "Add products" on a purchase bill): its state, and the API body it becomes. */

export const NEW_CATEGORY = 'new'

export type VariantRow = {
  rowKey: string
  id?: number
  sku: string
  label: string
  ageBand: AgeBand | ''
  mrp: string
  price: string
  barcode: string
  /** Purchase price in rupees (owner/developer only). */
  cost: string
  isActive: boolean
  stock: number
}

export type FormState = {
  name: string
  description: string
  gender: Gender
  isActive: boolean
  reserve: string
  reserveNotApplicable: boolean
  category: string
  newSubName: string
  newSubParent: string
  variants: VariantRow[]
}

const rupees = (paise: number) => String(paise / 100)

export const blankVariant = (): VariantRow => ({
  rowKey: crypto.randomUUID(),
  sku: '',
  label: '',
  ageBand: '',
  mrp: '',
  price: '',
  barcode: '',
  cost: '',
  isActive: true,
  stock: 0,
})

export function toForm(product?: Product): FormState {
  if (!product) {
    return {
      name: '',
      description: '',
      gender: 'UNISEX',
      isActive: true,
      reserve: String(DEFAULT_RESERVE),
      reserveNotApplicable: false,
      category: '',
      newSubName: '',
      newSubParent: '',
      variants: [blankVariant()],
    }
  }
  return {
    name: product.name,
    description: product.description,
    gender: product.gender,
    isActive: product.isActive,
    reserve: String(product.websiteReserve || DEFAULT_RESERVE),
    reserveNotApplicable: product.websiteReserve === 0,
    category: String(product.categoryId),
    newSubName: '',
    newSubParent: '',
    variants: product.variants.map((v) => ({
      rowKey: `v${v.id}`,
      id: v.id,
      sku: v.sku,
      label: v.label,
      ageBand: v.ageBand ?? '',
      mrp: rupees(v.mrp),
      price: rupees(v.price),
      barcode: v.barcode ?? '',
      cost: v.costPrice != null ? rupees(v.costPrice) : '',
      isActive: v.isActive,
      stock: v.inventory.filter((l) => l.location.code !== 'WEB').reduce((sum, l) => sum + l.quantity, 0),
    })),
  }
}

/** Builds the API body, or returns the first problem a person can fix in the form. */
/** `withCost`: owner/developer, who see and may change purchase prices; others never send them. */
export function toInput(form: FormState, withCost: boolean): ProductInput | string {
  if (form.name.trim().length < 2) return 'Enter a product name.'
  if (form.variants.length === 0) return 'Add at least one size.'
  const reserve = form.reserveNotApplicable ? 0 : Number(form.reserve)
  if (!Number.isInteger(reserve) || reserve < 0 || reserve > 10_000) return 'Keep back for shops: enter a whole number of pieces.'
  const variants = []
  for (const [i, v] of form.variants.entries()) {
    const mrp = parseRupees(v.mrp)
    const price = parseRupees(v.price)
    const row = `Size ${i + 1}`
    if (!v.sku.trim() || !v.label.trim()) return `${row}: enter a SKU and a size label.`
    if (mrp === null || price === null) return `${row}: enter MRP and price in rupees, e.g. 799 or 799.50.`
    if (price > mrp) return `${row}: price cannot be above MRP.`
    const cost = v.cost.trim() ? parseRupees(v.cost) : null
    if (withCost && v.cost.trim() && cost === null) return `${row}: enter the purchase price in rupees, or leave it empty.`
    variants.push({
      ...(withCost ? { costPrice: cost } : {}),
      id: v.id,
      sku: v.sku.trim(),
      label: v.label.trim(),
      ageBand: v.ageBand || null,
      mrp,
      price,
      barcode: v.barcode.trim() || null,
      isActive: v.isActive,
      sortOrder: i,
    })
  }
  const base = {
    name: form.name.trim(),
    description: form.description.trim(),
    gender: form.gender,
    isActive: form.isActive,
    websiteReserve: reserve,
    variants,
  }
  if (form.category === NEW_CATEGORY) {
    if (form.newSubName.trim().length < 2) return 'Enter a name for the new subcategory.'
    if (!form.newSubParent) return 'Choose the main category for the new subcategory.'
    return { ...base, newSubcategory: { name: form.newSubName.trim(), parentId: Number(form.newSubParent) } }
  }
  if (!form.category) return 'Choose a category.'
  return { ...base, categoryId: Number(form.category) }
}
