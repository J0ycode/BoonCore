import { formatPaise } from './format.ts'
import { STATUS_LABEL, type BillStatus } from './purchases.ts'

/**
 * Bill archive filters <-> URL query. The URL is the single source of truth, so a filtered view can be shared and the
 * back button steps through filter changes. Amounts are rupees in the URL and paise for the API.
 */

export const BILL_STATUSES: BillStatus[] = ['DRAFT', 'VERIFIED', 'DISCARDED']
export const READ_STATES = ['reading', 'done', 'failed'] as const
export type ReadState = (typeof READ_STATES)[number]
export const READ_LABEL: Record<ReadState, string> = { reading: 'Reading', done: 'Read', failed: 'Not read' }
export const BILL_SORTS = ['createdAt', 'billDate', 'total', 'supplier', 'billNumber'] as const
export type BillSort = (typeof BILL_SORTS)[number]
export const SORT_LABEL: Record<BillSort, string> = { createdAt: 'Upload date', billDate: 'Bill date', total: 'Total', supplier: 'Supplier', billNumber: 'Bill number' }
export const BROWSE_VIEWS = ['all', 'supplier', 'date', 'status', 'location', 'folders'] as const
export type BrowseView = (typeof BROWSE_VIEWS)[number]
export const BROWSE_LABEL: Record<BrowseView, string> = {
  all: 'All bills',
  supplier: 'By supplier',
  date: 'By month',
  status: 'By status',
  location: 'By location',
  folders: 'My folders',
}

export type BillFilters = {
  q?: string
  status: BillStatus[]
  read: ReadState[]
  supplier: number[]
  location: number[]
  uploadedBy: number[]
  verifiedBy: number[]
  folder: number[]
  billFrom?: string
  billTo?: string
  upFrom?: string
  upTo?: string
  /** Rupees. */
  min?: number
  max?: number
  source?: 'file' | 'manual'
  product?: string
  duplicate?: boolean
  year?: number
  month?: number
  sort: BillSort
  dir: 'asc' | 'desc'
  page: number
}

export type ArchiveView = { browse: BrowseView; layout: 'list' | 'grid' }

const LIST_KEYS = ['supplier', 'location', 'uploadedBy', 'verifiedBy', 'folder'] as const
const DATE_KEYS = ['billFrom', 'billTo', 'upFrom', 'upTo'] as const

export const emptyFilters = (): BillFilters => ({
  status: [],
  read: [],
  supplier: [],
  location: [],
  uploadedBy: [],
  verifiedBy: [],
  folder: [],
  sort: 'createdAt',
  dir: 'desc',
  page: 1,
})

const isYmd = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
const listOf = (params: URLSearchParams, key: string) => params.getAll(key).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean)
const idsOf = (params: URLSearchParams, key: string) => [...new Set(listOf(params, key).map(Number).filter((n) => Number.isInteger(n) && n > 0))]
const pick = <T extends string>(allowed: readonly T[], value: string | null): T | undefined => allowed.find((a) => a === value)
const intIn = (value: string | null, lo: number, hi: number) => {
  if (value === null || value.trim() === '') return undefined
  const n = Number(value)
  return Number.isInteger(n) && n >= lo && n <= hi ? n : undefined
}
const amount = (value: string | null) => {
  if (value === null || value.trim() === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 && n <= 10_000_000 ? Math.round(n * 100) / 100 : undefined
}

/** Reads the filters from the URL; unknown or malformed values are ignored rather than breaking the page. */
export function parseFilters(params: URLSearchParams): BillFilters {
  const f = emptyFilters()
  const q = params.get('q')?.trim()
  if (q) f.q = q.slice(0, 100)
  f.status = [...new Set(listOf(params, 'status').flatMap((s) => pick(BILL_STATUSES, s) ?? []))]
  f.read = [...new Set(listOf(params, 'read').flatMap((s) => pick(READ_STATES, s) ?? []))]
  for (const key of LIST_KEYS) f[key] = idsOf(params, key)
  for (const key of DATE_KEYS) {
    const v = params.get(key)
    if (isYmd(v)) f[key] = v
  }
  f.min = amount(params.get('min'))
  f.max = amount(params.get('max'))
  f.source = pick(['file', 'manual'] as const, params.get('source'))
  const product = params.get('product')?.trim()
  if (product) f.product = product.slice(0, 100)
  const dup = params.get('duplicate')
  if (dup === '1' || dup === '0') f.duplicate = dup === '1'
  f.year = intIn(params.get('year'), 2000, 2100)
  f.month = f.year ? intIn(params.get('month'), 1, 12) : undefined
  f.sort = pick(BILL_SORTS, params.get('sort')) ?? 'createdAt'
  f.dir = params.get('dir') === 'asc' ? 'asc' : 'desc'
  f.page = intIn(params.get('page'), 1, 10_000) ?? 1
  for (const k of Object.keys(f) as (keyof BillFilters)[]) if (f[k] === undefined) delete f[k]
  return f
}

export function parseView(params: URLSearchParams): ArchiveView {
  return { browse: pick(BROWSE_VIEWS, params.get('browse')) ?? 'all', layout: params.get('layout') === 'grid' ? 'grid' : 'list' }
}

/** The URL query for these filters (defaults left out, so a plain list is a plain URL). */
export function filtersToParams(f: BillFilters, view?: Partial<ArchiveView>): URLSearchParams {
  const p = new URLSearchParams()
  if (view?.browse && view.browse !== 'all') p.set('browse', view.browse)
  if (view?.layout === 'grid') p.set('layout', 'grid')
  if (f.q) p.set('q', f.q)
  if (f.status.length) p.set('status', f.status.join(','))
  if (f.read.length) p.set('read', f.read.join(','))
  for (const key of LIST_KEYS) if (f[key].length) p.set(key, f[key].join(','))
  for (const key of DATE_KEYS) if (f[key]) p.set(key, f[key])
  if (f.min !== undefined) p.set('min', String(f.min))
  if (f.max !== undefined) p.set('max', String(f.max))
  if (f.source) p.set('source', f.source)
  if (f.product) p.set('product', f.product)
  if (f.duplicate !== undefined) p.set('duplicate', f.duplicate ? '1' : '0')
  if (f.year) p.set('year', String(f.year))
  if (f.year && f.month) p.set('month', String(f.month))
  if (f.sort !== 'createdAt') p.set('sort', f.sort)
  if (f.dir !== 'desc') p.set('dir', f.dir)
  if (f.page > 1) p.set('page', String(f.page))
  return p
}

/** The API query: same names, amounts in paise. Used for the list and the CSV export. */
export function apiQuery(f: BillFilters, pageSize?: number): string {
  const p = filtersToParams(f)
  p.delete('min')
  p.delete('max')
  if (f.min !== undefined) p.set('minTotal', String(Math.round(f.min * 100)))
  if (f.max !== undefined) p.set('maxTotal', String(Math.round(f.max * 100)))
  if (pageSize) p.set('pageSize', String(pageSize))
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** Applies a change and goes back to page 1 (a page number from another filter makes no sense). */
export const withFilters = (f: BillFilters, changes: Partial<BillFilters>): BillFilters => {
  const next = { ...f, page: 1, ...changes }
  for (const k of Object.keys(next) as (keyof BillFilters)[]) if (next[k] === undefined) delete next[k]
  if (!next.year) delete next.month
  return next
}

/** Every filter off; sort order is kept. */
export const clearFilters = (f: BillFilters): BillFilters => ({ ...emptyFilters(), sort: f.sort, dir: f.dir })

/** Filters in use, excluding the search box (it is always visible). Ranges count once. */
export function activeFilterCount(f: BillFilters): number {
  let n = 0
  for (const key of ['status', 'read', ...LIST_KEYS] as const) if (f[key].length) n++
  if (f.billFrom || f.billTo) n++
  if (f.upFrom || f.upTo) n++
  if (f.min !== undefined || f.max !== undefined) n++
  if (f.source) n++
  if (f.product) n++
  if (f.duplicate !== undefined) n++
  if (f.year) n++
  return n
}

/** Names for ids in chips, from the archive summary. */
export type FilterNames = {
  suppliers?: Map<number, string>
  locations?: Map<number, string>
  people?: Map<number, string>
  folders?: Map<number, string>
}
export type FilterChip = { key: string; label: string; next: BillFilters }

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const monthName = (month: number) => MONTHS[month - 1] ?? String(month)
const ymdLabel = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number)
  return `${d} ${monthName(m).slice(0, 3)} ${y}`
}
const rangeLabel = (from: string | undefined, to: string | undefined, fmt: (s: string) => string) =>
  from && to ? `${fmt(from)} – ${fmt(to)}` : from ? `from ${fmt(from)}` : `until ${fmt(to!)}`
const rupees = (n: number) => formatPaise(Math.round(n * 100))

/** One removable chip per applied value; `next` is the filters without it. */
export function filterChips(f: BillFilters, names: FilterNames = {}): FilterChip[] {
  const chips: FilterChip[] = []
  const name = (map: Map<number, string> | undefined, id: number) => map?.get(id) ?? `#${id}`
  const lists: { key: (typeof LIST_KEYS)[number]; label: string; map: Map<number, string> | undefined }[] = [
    { key: 'folder', label: 'Folder', map: names.folders },
    { key: 'supplier', label: 'Supplier', map: names.suppliers },
    { key: 'location', label: 'Location', map: names.locations },
    { key: 'uploadedBy', label: 'Uploaded by', map: names.people },
    { key: 'verifiedBy', label: 'Verified by', map: names.people },
  ]
  if (f.q) chips.push({ key: 'q', label: `Search: ${f.q}`, next: withFilters(f, { q: undefined }) })
  for (const { key, label, map } of lists) {
    for (const id of f[key]) chips.push({ key: `${key}:${id}`, label: `${label}: ${name(map, id)}`, next: withFilters(f, { [key]: f[key].filter((x) => x !== id) }) })
  }
  for (const s of f.status) chips.push({ key: `status:${s}`, label: `Status: ${STATUS_LABEL[s]}`, next: withFilters(f, { status: f.status.filter((x) => x !== s) }) })
  for (const r of f.read) chips.push({ key: `read:${r}`, label: `Reading: ${READ_LABEL[r]}`, next: withFilters(f, { read: f.read.filter((x) => x !== r) }) })
  if (f.year) {
    chips.push({ key: 'period', label: f.month ? `Month: ${monthName(f.month)} ${f.year}` : `Year: ${f.year}`, next: withFilters(f, { year: undefined, month: undefined }) })
  }
  if (f.billFrom || f.billTo) chips.push({ key: 'billDate', label: `Bill date: ${rangeLabel(f.billFrom, f.billTo, ymdLabel)}`, next: withFilters(f, { billFrom: undefined, billTo: undefined }) })
  if (f.upFrom || f.upTo) chips.push({ key: 'uploaded', label: `Uploaded: ${rangeLabel(f.upFrom, f.upTo, ymdLabel)}`, next: withFilters(f, { upFrom: undefined, upTo: undefined }) })
  if (f.min !== undefined || f.max !== undefined) {
    const label = f.min !== undefined && f.max !== undefined ? `${rupees(f.min)} – ${rupees(f.max)}` : f.min !== undefined ? `at least ${rupees(f.min)}` : `up to ${rupees(f.max!)}`
    chips.push({ key: 'total', label: `Total: ${label}`, next: withFilters(f, { min: undefined, max: undefined }) })
  }
  if (f.source) chips.push({ key: 'source', label: f.source === 'file' ? 'Has a photo or PDF' : 'Typed in by hand', next: withFilters(f, { source: undefined }) })
  if (f.product) chips.push({ key: 'product', label: `Product: ${f.product}`, next: withFilters(f, { product: undefined }) })
  if (f.duplicate !== undefined) chips.push({ key: 'duplicate', label: f.duplicate ? 'Flagged as duplicate' : 'Not flagged as duplicate', next: withFilters(f, { duplicate: undefined }) })
  return chips
}

/** Breadcrumb trail for the folder being browsed, derived from the view and filters. */
export function breadcrumbs(view: ArchiveView, f: BillFilters, names: FilterNames = {}): { label: string; next: { view: ArchiveView; filters: BillFilters } | null }[] {
  const root = { label: 'All bills', next: { view: { ...view, browse: 'all' as const }, filters: clearFilters(f) } }
  if (view.browse === 'all') return [{ ...root, next: null }]
  const section = { label: BROWSE_LABEL[view.browse], next: { view, filters: clearFilters(f) } }
  const leaf = (label: string | null) => (label ? [root, section, { label, next: null }] : [root, { ...section, next: null }])
  switch (view.browse) {
    case 'supplier':
      return leaf(f.supplier.length === 1 ? (names.suppliers?.get(f.supplier[0]) ?? `#${f.supplier[0]}`) : null)
    case 'location':
      return leaf(f.location.length === 1 ? (names.locations?.get(f.location[0]) ?? `#${f.location[0]}`) : null)
    case 'status':
      return leaf(f.status.length === 1 ? STATUS_LABEL[f.status[0]] : null)
    case 'folders':
      return leaf(f.folder.length === 1 ? (names.folders?.get(f.folder[0]) ?? `#${f.folder[0]}`) : null)
    case 'date': {
      if (!f.year) return leaf(null)
      const year = { label: String(f.year), next: { view, filters: withFilters(clearFilters(f), { year: f.year }) } }
      return f.month ? [root, section, year, { label: monthName(f.month), next: null }] : [root, section, { ...year, next: null }]
    }
  }
}
