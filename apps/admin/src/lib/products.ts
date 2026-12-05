import { request } from './api.ts'
import type { ImageVariant } from './thumb.ts'

export type Gender = 'BOY' | 'GIRL' | 'UNISEX'
export type AgeBand = 'NEWBORN' | 'M0_3' | 'M3_6' | 'M6_12' | 'M12_24' | 'Y2_4' | 'Y4_PLUS' | 'MOM'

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

export type WebsiteStatus = 'NOT_LISTED' | 'DRAFT' | 'LIVE'

export const WEBSITE_STATUS_LABEL: Record<WebsiteStatus, string> = { LIVE: 'Live', DRAFT: 'Draft', NOT_LISTED: 'Not listed' }

export type ProductListItem = {
  id: number
  name: string
  slug: string
  isActive: boolean
  websiteStatus: WebsiteStatus
  /** Website category; publishing needs one. */
  websiteCategoryId: number | null
  /** Pieces kept back for the shops; 0 = sell the full stock online. */
  websiteReserve: number
  price: number
  mrp: number
  category: { id: number; name: string }
  thumbnail: { url: string; alt: string; variants?: ImageVariant[] | null } | null
  variantCount: number
  /** Pooled website stock over all sizes. */
  totalStock: number
  webLowStock: boolean
  updatedAt: string
}

export type Page<T> = { items: T[]; total: number; page: number; pageSize: number }

export type ProductImage = { id: number; url: string; alt: string; sortOrder: number; variants?: ImageVariant[] | null }

export type ProductVariant = {
  id: number
  sku: string
  label: string
  ageBand: AgeBand | null
  mrp: number
  price: number
  barcode: string | null
  isActive: boolean
  sortOrder: number
  /** Pooled website stock: all active physical locations minus the product's reserve. */
  stock: number
  inventory: { quantity: number; lowStockThreshold: number; location: { id: number; name: string; code: string; active: boolean } }[]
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
  /** Where the website files the product; null = on no category page, and it cannot go live. */
  websiteCategoryId: number | null
  collections: { id: number; name: string }[]
  images: ProductImage[]
  variants: ProductVariant[]
  updatedAt: string
}

export type CategoryNode = { id: number; name: string; slug: string; children: { id: number; name: string; slug: string }[] }
export type Collection = { id: number; name: string }

/** Website content only; sizes, SKUs and prices are edited in the store system. */
export type WebsiteContentInput = {
  description: string
  websiteCategoryId?: number
  newSubcategory?: { name: string; parentId: number }
  collectionIds: number[]
  websiteStatus: WebsiteStatus
}

export type ProductListParams = {
  q?: string
  page?: number
  pageSize?: number
  categoryId?: number
  active?: boolean
  lowStock?: boolean
  websiteStatus?: WebsiteStatus
}

export const productsQueryKey = ['admin', 'products'] as const
export const productQueryKey = (id: number) => ['admin', 'products', id] as const
export const categoriesQueryKey = ['admin', 'products', 'categories'] as const
export const collectionsQueryKey = ['admin', 'products', 'collections'] as const

export function fetchProducts(params: ProductListParams) {
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') qs.set(key, String(value))
  }
  const query = qs.toString()
  return request<Page<ProductListItem>>('GET', `/products${query ? `?${query}` : ''}`)
}

export const fetchProduct = async (id: number) => (await request<{ product: Product }>('GET', `/products/${id}`)).product

export const fetchCategories = async () =>
  (await request<{ categories: CategoryNode[] }>('GET', '/products/categories')).categories

/** The website's own tree (4 main categories and their subcategories), used for website placement. */
export const webCategoriesQueryKey = ['admin', 'web-categories'] as const
export const fetchWebCategories = async () =>
  (await request<{ categories: CategoryNode[] }>('GET', '/web-categories')).categories

export const fetchCollections = async () =>
  (await request<{ collections: Collection[] }>('GET', '/products/collections')).collections

export const updateWebsiteContent = async (id: number, input: WebsiteContentInput) =>
  (await request<{ product: Product }>('PUT', `/products/${id}`, input)).product

/** Going live needs a website category: pass one when the product has none yet. */
export const setWebsiteStatus = async (id: number, websiteStatus: WebsiteStatus, websiteCategoryId?: number) =>
  (await request<{ product: Product }>('PATCH', `/products/${id}/status`, { websiteStatus, websiteCategoryId })).product

export async function uploadProductImages(id: number, files: File[]) {
  const form = new FormData()
  for (const file of files) form.append('images', file)
  return (await request<{ product: Product }>('POST', `/products/${id}/images`, form)).product
}

export const reorderProductImages = async (id: number, imageIds: number[]) =>
  (await request<{ product: Product }>('PATCH', `/products/${id}/images/order`, { imageIds })).product

export const deleteProductImage = async (id: number, imageId: number) =>
  (await request<{ product: Product }>('DELETE', `/products/${id}/images/${imageId}`)).product
