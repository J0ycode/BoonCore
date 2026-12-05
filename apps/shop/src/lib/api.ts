import { queryOptions, useQuery } from '@tanstack/react-query'
import type { ImageVariant } from './images.ts'

/** width/height/variants are absent or null for images that predate the upload pipeline. */
export type ProductImage = { url: string; alt: string; width?: number | null; height?: number | null; variants?: ImageVariant[] | null }

export type Gender = 'BOY' | 'GIRL' | 'UNISEX'
export type AgeBand = 'NEWBORN' | 'M0_3' | 'M3_6' | 'M6_12' | 'M12_24' | 'Y2_4' | 'Y4_PLUS' | 'MOM'

export type CategoryNode = {
  id: number
  name: string
  slug: string
  children: { id: number; name: string; slug: string }[]
}

export type Collection = { id: number; name: string; slug: string }

export type ProductListItem = {
  id: number
  name: string
  slug: string
  price: number
  mrp: number
  gender: Gender
  image: ProductImage | null
  inStock: boolean
  /** In stock but only a few pieces left across all sizes. */
  lowStock?: boolean
  /** Added in the last 30 days. */
  isNew?: boolean
  /** Among the top sellers of the last 30 days. */
  bestSeller?: boolean
  /** Every active size in order, for the size run. */
  sizes?: { label: string; inStock: boolean }[]
  discountPercent: number
  /** Only present if the listing endpoint includes ratings. */
  avgRating?: number | null
  reviewCount?: number
}

export type ProductList = {
  items: ProductListItem[]
  total: number
  page: number
  pageCount: number
  category: { name: string; slug: string; parent: { name: string; slug: string } | null } | null
  /** Filter options with counts; empty lists mean the filter does not apply to this listing. */
  facets: {
    gender: { value: Gender; count: number }[]
    age: { value: AgeBand; count: number }[]
    price: { key: string; label: string; count: number }[]
  }
}

export const genderLabels: Record<Gender, string> = { BOY: 'Boy', GIRL: 'Girl', UNISEX: 'Unisex' }

export type ProductDetail = {
  id: number
  name: string
  slug: string
  description: string
  gender: Gender
  price: number
  mrp: number
  discountPercent: number
  isNew: boolean
  bestSeller: boolean
  lowStock: boolean
  /** Null when the product is not filed under any website category yet. */
  category: { name: string; slug: string; parent: { name: string; slug: string } | null } | null
  images: (ProductImage & { id: number })[]
  variants: {
    id: number
    sku: string
    label: string
    ageBand: AgeBand | null
    price: number
    mrp: number
    inStock: boolean
    lowStock: boolean
    discountPercent: number
  }[]
  related: ProductListItem[]
  avgRating: number | null
  reviewCount: number
}

export class ApiError extends Error {
  status: number
  /** Extra fields from the API error body, e.g. cooldownSeconds. */
  data: Record<string, unknown>

  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.data = data
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export async function request<T>(method: Method, path: string, body?: unknown, signal?: AbortSignal, headers?: Record<string, string>): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    signal,
    credentials: 'same-origin',
    headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as ({ error?: string } & Record<string, unknown>) | null
    throw new ApiError(res.status, data?.error ?? res.statusText, data ?? {})
  }
  // 201/204 responses may have no body.
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

export const get = <T,>(path: string, signal?: AbortSignal) => request<T>('GET', path, undefined, signal)

/** Shown when the API error carries nothing useful for a customer. */
export const errorMessage = (err: unknown, fallback = 'Something went wrong. Please try again.') =>
  err instanceof ApiError && err.status < 500 && err.message ? err.message : fallback

export const ageLabels: Record<AgeBand, string> = {
  NEWBORN: 'Newborn',
  M0_3: '0-3 Months',
  M3_6: '3-6 Months',
  M6_12: '6-12 Months',
  M12_24: '12-24 Months',
  Y2_4: '2-4 Years',
  Y4_PLUS: '4+ Years',
  MOM: 'Mom',
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

/** API money is integer paise. */
export const formatPrice = (paise: number) => inr.format(paise / 100)

export const useCategories = () =>
  useQuery({ queryKey: ['categories'], queryFn: () => get<CategoryNode[]>('/categories'), staleTime: 10 * 60_000 })

export const useCollections = () =>
  useQuery({ queryKey: ['collections'], queryFn: () => get<Collection[]>('/collections'), staleTime: 10 * 60_000 })

/** `params` is passed straight through as the query string; see the API's listProductsQuery. */
export const useProducts = (params: URLSearchParams | Record<string, string>) => {
  const qs = new URLSearchParams(params).toString()
  return useQuery({
    queryKey: ['products', qs],
    queryFn: () => get<ProductList>(`/products?${qs}`),
    placeholderData: (prev) => prev,
  })
}

/** Shared by the product page and link prefetching so both fill the same cache entry. */
export const productQuery = (slug: string) =>
  queryOptions({
    queryKey: ['product', slug],
    queryFn: () => get<ProductDetail>(`/products/${encodeURIComponent(slug)}`),
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 1,
    // Catalog data changes rarely; stock is re-checked at checkout.
    staleTime: 2 * 60_000,
  })

export const useProduct = (slug: string) => useQuery(productQuery(slug))

/** phone is null for accounts made by Google or an email code until a phone is added. */
/** `limited`: signed in with phone + name only (unverified): addresses are masked, past orders are summaries, no Boon Credits. */
export type Customer = { id: number; name: string; phone: string | null; email: string | null; limited?: boolean }

export type CartVariant = {
  id: number
  sku: string
  size: string
  price: number
  mrp: number
  /** null for guest lines: the product page only knows in/out of stock, not the count. */
  stock: number | null
  product: { id: number; slug: string; name: string; image: string | null; imageVariants?: ImageVariant[] | null }
}
export type CartItem = { variantId: number; qty: number; variant: CartVariant }
export type Cart = { items: CartItem[] }

export type WishlistProduct = {
  id: number
  slug: string
  name: string
  price: number
  mrp: number
  image: string | null
  imageVariants?: ImageVariant[] | null
}
export type WishlistItem = { productId: number; product: WishlistProduct }
export type Wishlist = { items: WishlistItem[] }

export type Address = {
  id: number
  /** Phone + name sign-in: an address it did not add, shown masked; checkout cannot use it. */
  masked?: boolean
  name: string
  phone: string
  line1: string
  line2: string | null
  landmark: string | null
  city: string
  state: string
  pincode: string
  isDefault: boolean
}
