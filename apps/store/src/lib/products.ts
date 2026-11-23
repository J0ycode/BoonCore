import { request } from './api.ts'
import type { Page } from './inventory.ts'

export type Gender = 'BOY' | 'GIRL' | 'UNISEX'
export type AgeBand = 'NEWBORN' | 'M0_3' | 'M3_6' | 'M6_12' | 'M12_24' | 'Y2_4' | 'Y4_PLUS' | 'MOM'
export type WebsiteStatus = 'NOT_LISTED' | 'DRAFT' | 'LIVE'

export const GENDERS: { value: Gender; label: string }[] = [
  { value: 'UNISEX', label: 'Unisex' },
  { value: 'BOY', label: 'Boy' },
  { value: 'GIRL', label: 'Girl' },
]

export const AGE_BANDS: { value: AgeBand; label: string }[] = [
  { value: 'NEWBORN', label: 'Newborn' },
  { value: 'M0_3', label: '0–3 months' },
  { value: 'M3_6', label: '3–6 months' },
  { value: 'M6_12', label: '6–12 months' },
  { value: 'M12_24', label: '12–24 months' },
  { value: 'Y2_4', label: '2–4 years' },
  { value: 'Y4_PLUS', label: '4+ years' },
  { value: 'MOM', label: 'Mom' },
]

export const WEBSITE_STATUS_LABEL: Record<WebsiteStatus, string> = { LIVE: 'On website', DRAFT: 'Website draft', NOT_LISTED: 'Not on website' }

export type ProductListItem = {
  id: number
  name: string
  slug: string
  isActive: boolean
  websiteStatus: WebsiteStatus
  websiteReserve: number
  price: number
  mrp: number
  category: { id: number; name: string }
  /** Usual dealer (name only), e.g. from the stock import. */
  supplier: { id: number; name: string } | null
  variantCount: number
  /** Lowest purchase price over the sizes; sent only to owner/developer. */
  costPrice?: number | null
  /** Pooled website stock over all sizes: every active location minus the reserve per size. */
  totalStock: number
  stock: { locationId: number; code: string; name: string; qty: number }[]
  /** Units ever received or added (not transfers between our locations). */
  stockAdded: number
  updatedAt: string
}

export type ProductVariant = {
  id: number
  sku: string
  label: string
  ageBand: AgeBand | null
  mrp: number
  price: number
  barcode: string | null
  /** Purchase price; sent only to owner/developer. */
  costPrice?: number | null
  /** First stocked (YYYY-MM-DD…), e.g. from the stock import. */
  stockedSince: string | null
  isActive: boolean
  sortOrder: number
  /** Pooled website stock for this size. */
  stock: number
  inventory: { quantity: number; location: { id: number; name: string; code: string } }[]
}

export type Product = {
  id: number
  name: string
  slug: string
  description: string
  gender: Gender
  isActive: boolean
  websiteStatus: WebsiteStatus
  websiteReserve: number
  price: number
  mrp: number
  categoryId: number
  category: { id: number; name: string; parentId: number | null }
  supplier: { id: number; name: string } | null
  variants: ProductVariant[]
  updatedAt: string
}

export type CategoryNode = { id: number; name: string; slug: string; children: { id: number; name: string; slug: string }[] }

export type VariantInput = {
  id?: number
  sku: string
  label: string
  ageBand?: AgeBand | null
  mrp: number
  price: number
  barcode: string | null
  /** Owner/developer only; omit to leave it unchanged (the API ignores it from other roles). */
  costPrice?: number | null
  isActive: boolean
  sortOrder: number
}

/** The store system owns names, sizes, SKUs, barcodes and prices. Photos and collections are added in the website admin. */
export type ProductInput = {
  name: string
  description: string
  gender: Gender
  isActive: boolean
  /** Pieces kept back for the shops; 0 = not applicable (sell the full stock online). Omitted = 2 on create, unchanged on edit. */
  websiteReserve?: number
  categoryId?: number
  newSubcategory?: { name: string; parentId: number }
  variants: VariantInput[]
}

export type ProductListParams = { q?: string; page?: number; pageSize?: number; categoryId?: number; supplierId?: number; active?: boolean; addedFrom?: string; addedTo?: string }

export type SendToWebsiteInput = { productIds: number[]; note?: string }

export const canSeeCost = (role: string | undefined) => role === 'OWNER' || role === 'DEVELOPER'

export const productsQueryKey = ['store', 'products'] as const
export const productQueryKey = (id: number) => ['store', 'products', id] as const
export const categoriesQueryKey = ['store', 'products', 'categories'] as const

export function fetchProducts(params: ProductListParams) {
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') qs.set(key, String(value))
  }
  const query = qs.toString()
  return request<Page<ProductListItem>>('GET', `/store-products${query ? `?${query}` : ''}`)
}

export const fetchProduct = async (id: number) => (await request<{ product: Product }>('GET', `/store-products/${id}`)).product

/** Units that came in (purchase bills, receipts, positive adjustments; never transfers between our locations) and units sold. */
export type StockSummary = {
  totalAdded: number
  totalSold: number
  sizes: { variantId: number; label: string; added: number; sold: number }[]
  recent: {
    id: number
    at: string
    qty: number
    size: string
    location: { id: number; name: string; code: string }
    by: string | null
    /** billId and billNo are null for roles that cannot open purchase bills. */
    source: { kind: 'PURCHASE_BILL'; billId: number | null; billNo: string | null } | { kind: 'RECEIVE' | 'ADJUST'; note: string | null }
  }[]
}
export const stockSummaryQueryKey = (id: number) => ['store', 'products', id, 'stock-summary'] as const
export const fetchStockSummary = (id: number) => request<StockSummary>('GET', `/store-products/${id}/stock-summary`)

export const suppliersQueryKey = ['store', 'products', 'suppliers'] as const
/** Suppliers named on products (names only), for the list filter. */
export const fetchProductSuppliers = async () =>
  (await request<{ suppliers: { id: number; name: string }[] }>('GET', '/store-products/suppliers')).suppliers

export const fetchCategories = async () =>
  (await request<{ categories: CategoryNode[] }>('GET', '/store-products/categories')).categories

export const createCategory = async (name: string) =>
  (await request<{ category: { id: number; name: string; slug: string } }>('POST', '/store-products/categories', { name })).category

export const createProduct = async (input: ProductInput) =>
  (await request<{ product: Product }>('POST', '/store-products', input)).product

export const updateProduct = async (id: number, input: ProductInput) =>
  (await request<{ product: Product }>('PUT', `/store-products/${id}`, input)).product

export const sendToWebsite = (input: SendToWebsiteInput) =>
  request<{ submitted: number[]; skipped: number[] }>('POST', '/store-products/send-to-website', input)

export const DEFAULT_RESERVE = 2
