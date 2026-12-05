import { request } from './api.ts'
import type { WebsiteStatus } from './products.ts'
import type { ImageVariant } from './thumb.ts'

/** A product the store system sent to the website inbox (see the API's admin-products/pipeline.ts). No stock moves. */
export type PendingSubmission = {
  id: number
  note: string | null
  createdAt: string
  submittedBy: { id: number; name: string } | null
  product: {
    id: number
    name: string
    websiteStatus: WebsiteStatus
    websiteReserve: number
    isActive: boolean
    price: number
    mrp: number
    category: { id: number; name: string }
    websiteCategory: { id: number; name: string } | null
    images: { url: string; alt: string; variants?: ImageVariant[] | null }[]
    /** Active sizes; stock is the pooled website quantity. */
    variants: { id: number; sku: string; label: string; barcode: string | null; mrp: number; price: number; stock: number }[]
  }
}

export type PipelineCounts = { pending: number; live: number; draft: number; notListed: number; archived: number }

export type ProductsTab = 'from-store' | 'live' | 'drafts' | 'not-listed' | 'archived'

export const PRODUCT_TABS: { id: ProductsTab; label: string; count: keyof PipelineCounts }[] = [
  { id: 'from-store', label: 'From store', count: 'pending' },
  { id: 'live', label: 'Live', count: 'live' },
  { id: 'drafts', label: 'To be processed', count: 'draft' },
  { id: 'not-listed', label: 'Not listed', count: 'notListed' },
  { id: 'archived', label: 'Archived', count: 'archived' },
]

/** Reads the tab from the URL; anything unknown falls back to From store when work is waiting, else Live. */
export function tabFromParam(value: string | null, pending: number): ProductsTab {
  const known = PRODUCT_TABS.find((t) => t.id === value)
  if (known) return known.id
  return pending > 0 ? 'from-store' : 'live'
}

/** List filters for a product tab. Archived ignores website status; the others show only active products. */
export function tabFilter(tab: Exclude<ProductsTab, 'from-store'>): { active: boolean; websiteStatus?: WebsiteStatus } {
  if (tab === 'archived') return { active: false }
  return { active: true, websiteStatus: tab === 'live' ? 'LIVE' : tab === 'drafts' ? 'DRAFT' : 'NOT_LISTED' }
}

/** Whole-percent discount of price against MRP; lives in @boon/ui so the store editor uses the same rule. */
export { discountPercent } from '@boon/ui'

/** "Keep back for shops" as shown to staff. */
export const reserveLabel = (reserve: number) => (reserve === 0 ? 'Not applicable (full stock online)' : `${reserve} kept back for shops`)

export const pipelineQueryKey = ['admin', 'products', 'pipeline'] as const

export const fetchPipelineCounts = async () =>
  (await request<{ counts: PipelineCounts }>('GET', '/products/pipeline/counts')).counts

export const fetchPendingSubmissions = async () =>
  (await request<{ submissions: PendingSubmission[] }>('GET', '/products/from-store')).submissions

export const acceptSubmission = (id: number, publish: boolean, websiteCategoryId?: number) =>
  request<unknown>('POST', `/products/from-store/${id}/accept`, { publish, websiteCategoryId })

export const rejectSubmission = (id: number, reason: string) => request<unknown>('POST', `/products/from-store/${id}/reject`, { reason })

/**
 * Link into the store system. VITE_STORE_URL wins; otherwise admin.<domain> maps to store.<domain>
 * and the local admin dev port 5174 to the store's 5175.
 */
export function storeSystemUrl(path: string, loc: { protocol: string; hostname: string; port: string } = window.location) {
  const configured = (import.meta.env.VITE_STORE_URL as string | undefined)?.replace(/\/$/, '')
  if (configured) return `${configured}${path}`
  if (loc.port === '5174') return `${loc.protocol}//${loc.hostname}:5175${path}`
  const host = loc.hostname.startsWith('admin.') ? `store.${loc.hostname.slice('admin.'.length)}` : loc.hostname
  return `${loc.protocol}//${host}${loc.port ? `:${loc.port}` : ''}${path}`
}
