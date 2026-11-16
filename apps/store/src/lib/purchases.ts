import { ApiError, request, type StaffUser } from './api.ts'

/** Purchase bills are owner/developer only; the API enforces the same rule (403 for STORE_STAFF and STAFF). */
export const canManagePurchases = (user: StaffUser) => user.role === 'OWNER' || user.role === 'DEVELOPER'

export type BillStatus = 'DRAFT' | 'VERIFIED' | 'DISCARDED'
export type ExtractStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED'

export type Supplier = {
  id: number
  name: string
  gstin: string | null
  phone: string | null
  email: string | null
  address: string | null
  notes: string | null
  bills: number
  hasTemplate: boolean
}
export type SupplierInput = { name: string; gstin: string | null; phone: string | null; email: string | null; address: string | null; notes: string | null }

export type BillListItem = {
  id: number
  billNumber: string | null
  billDate: string | null
  total: number | null
  status: BillStatus
  extractStatus: ExtractStatus
  confidence: number | null
  createdAt: string
  itemCount: number
  supplier: { id: number; name: string; gstin: string | null } | null
  location: { id: number; name: string; code: string } | null
  verifiedAt: string | null
  pageCount: number
  hasThumb: boolean
  duplicateOfId: number | null
  notes: string | null
  uploadedBy: { id: number; name: string }
  verifiedBy: { id: number; name: string } | null
  folders: { id: number; name: string }[]
}

export type CellField = 'description' | 'hsn' | 'qty' | 'rate' | 'mrp' | 'discountPct' | 'taxPct' | 'amount'

export type BillItem = {
  id: number
  line: number
  description: string
  hsn: string | null
  qty: number
  unit: string | null
  unitCost: number | null
  mrp: number | null
  sellingPrice: number | null
  discountPct: number | null
  taxPct: number | null
  amount: number | null
  variantId: number | null
  updateMrp: boolean
  updatePrice: boolean
  cellConfidence: Partial<Record<CellField, number>> | null
  variant: { id: number; sku: string; label: string; mrp: number; price: number; product: { id: number; name: string } } | null
}

export type ItemSuggestion = {
  variantId: number
  productId: number
  name: string
  label: string
  sku: string
  mrp: number
  price: number
  score: number
  via: 'code' | 'supplier' | 'name'
}

export type Extracted = {
  parsed: {
    supplier: { name: string | null; gstin: string | null; gstinValid: boolean; phone: string | null; email: string | null; address: string | null }
    layout: 'header' | 'template' | 'arithmetic' | 'none'
    checks: { rowsChecked: number; rowsOk: number; sumMatches: boolean | null }
  } | null
  supplierSuggestions: { id: number; name: string; gstin: string | null; score: number; via: 'gstin' | 'name' }[]
  itemSuggestions: Record<string, ItemSuggestion[]>
  duplicateOf: { id: number; billNumber: string } | null
  source: string[]
  notes: string[]
}

export type Bill = {
  id: number
  status: BillStatus
  extractStatus: ExtractStatus
  extractError: string | null
  billNumber: string | null
  billDate: string | null
  locationId: number | null
  supplierId: number | null
  subtotal: number | null
  tax: number | null
  total: number | null
  confidence: number | null
  discardReason: string | null
  rawText: string | null
  extracted: Extracted | null
  createdAt: string
  verifiedAt: string | null
  supplier: { id: number; name: string; gstin: string | null; phone: string | null; address: string | null } | null
  location: { id: number; name: string; code: string; type: string } | null
  uploadedBy: { id: number; name: string }
  verifiedBy: { id: number; name: string } | null
  files: { index: number; mime: string; bytes: number; name: string }[]
  items: BillItem[]
  notes: string | null
  hasThumb: boolean
  folders: { id: number; name: string }[]
}

export type BillItemInput = Omit<BillItem, 'id' | 'variant'>
export type BillInput = {
  supplierId: number | null
  newSupplier?: SupplierInput
  billNumber: string | null
  billDate: string | null
  locationId: number | null
  subtotal: number | null
  tax: number | null
  total: number | null
  items: BillItemInput[]
}

type Page<T> = { items: T[]; total: number; page: number; pageSize: number }

export const purchasesQueryKey = ['store', 'purchase-bills'] as const
export const billQueryKey = (id: number) => ['store', 'purchase-bills', id] as const
export const suppliersQueryKey = ['store', 'purchase-bills', 'suppliers'] as const

const qs = (params: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') s.set(k, String(v))
  const out = s.toString()
  return out ? `?${out}` : ''
}

export const fetchBill = async (id: number) => (await request<{ bill: Bill }>('GET', `/purchase-bills/${id}`)).bill
export function uploadBill(files: File[]) {
  const form = new FormData()
  for (const f of files) form.append('files', f)
  return request<{ bill: { id: number } }>('POST', '/purchase-bills', form)
}
/** Starts an empty draft for a bill typed in by hand (no photo or PDF). */
export const createManualBill = () => request<{ bill: { id: number } }>('POST', '/purchase-bills/manual')
export const saveBill = async (id: number, input: BillInput) => (await request<{ bill: Bill }>('PUT', `/purchase-bills/${id}`, input)).bill
export const verifyBill = async (id: number) => (await request<{ bill: Bill }>('POST', `/purchase-bills/${id}/verify`)).bill
export const discardBill = async (id: number, reason: string) => (await request<{ bill: Bill }>('POST', `/purchase-bills/${id}/discard`, { reason })).bill
export const rereadBill = (id: number) => request<{ ok: true }>('POST', `/purchase-bills/${id}/extract`)
export const billFileUrl = (id: number, index: number) => `/api/admin/purchase-bills/${id}/files/${index}`
/** First-page thumbnail (authed, privately cached). Only for bills with `hasThumb`. */
export const billThumbUrl = (id: number) => `/api/admin/purchase-bills/${id}/thumb`
export const saveBillNotes = async (id: number, notes: string) => (await request<{ bill: Bill }>('PUT', `/purchase-bills/${id}/notes`, { notes })).bill

// ---------------------------------------------------------------- Archive and folders

export type BillFolder = { id: number; name: string; count: number; createdAt: string }
export type Named = { id: number; name: string; count: number }
export type ArchiveSummary = {
  total: number
  status: { status: BillStatus; count: number }[]
  suppliers: Named[]
  noSupplier: number
  locations: Named[]
  years: { year: number; count: number; months: { month: number; count: number }[] }[]
  folders: BillFolder[]
  uploaders: Named[]
  verifiers: Named[]
}

export const archiveQueryKey = ['store', 'purchase-bills', 'archive'] as const
export const fetchArchive = () => request<ArchiveSummary>('GET', '/purchase-bills/archive')
/** The filtered bill list; `query` comes from billFilters.apiQuery. */
export const fetchBillPage = (query: string) => request<Page<BillListItem>>('GET', `/purchase-bills${query}`)
export const billsCsvUrl = (query: string) => `/api/admin/purchase-bills/export.csv${query}`
export const foldersQueryKey = ['store', 'purchase-bills', 'folders'] as const
export const fetchFolders = async () => (await request<{ items: BillFolder[] }>('GET', '/purchase-bills/folders')).items
export const createFolder = (name: string) => request<{ folder: { id: number; name: string } }>('POST', '/purchase-bills/folders', { name })
export const renameFolder = (id: number, name: string) => request<{ folder: { id: number; name: string } }>('PUT', `/purchase-bills/folders/${id}`, { name })
export const deleteFolder = (id: number, removeBills = false) =>
  request<{ removedFromFolder: number }>('DELETE', `/purchase-bills/folders/${id}${removeBills ? '?removeBills=1' : ''}`)
export const fileBills = (folderId: number, billIds: number[], remove = false) =>
  request<{ changed: number }>('POST', `/purchase-bills/folders/${folderId}/bills`, { billIds, remove })

/** The bulk ZIP limit the API enforces (bills per download). */
export const MAX_ZIP_BILLS = 200

/** Downloads the selected bills' files as one ZIP (a POST, so it is fetched and saved rather than linked). */
export async function downloadBillsZip(billIds: number[]) {
  const res = await fetch('/api/admin/purchase-bills/download.zip', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ billIds }),
  })
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null
    throw new ApiError(res.status, data?.error ?? res.statusText)
  }
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a')
  a.href = url
  a.download = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'purchase-bills.zip'
  document.body.append(a)
  a.click()
  a.remove()
  // Give the browser a moment to start the download before the blob goes.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export const fetchSuppliers = async (q?: string) => (await request<{ items: Supplier[] }>('GET', `/purchase-bills/suppliers${qs({ q })}`)).items
export const createSupplier = (input: SupplierInput) => request<{ supplier: Supplier }>('POST', '/purchase-bills/suppliers', input)
export const updateSupplier = (id: number, input: SupplierInput) => request<{ supplier: Supplier }>('PUT', `/purchase-bills/suppliers/${id}`, input)

/** True while the server is still reading the bill; the review screen polls until it is done. */
export const isReading = (s: ExtractStatus) => s === 'PENDING' || s === 'RUNNING'

export const STATUS_LABEL: Record<BillStatus, string> = { DRAFT: 'Draft', VERIFIED: 'Stock added', DISCARDED: 'Discarded' }

/** Cells read with less confidence than this are highlighted for the owner to check (matches the API). */
export const LOW_CONFIDENCE = 70
export const isLowConfidence = (item: Pick<BillItem, 'cellConfidence'>, field: CellField) => {
  const c = item.cellConfidence?.[field]
  return c !== undefined && c < LOW_CONFIDENCE
}

export const ACCEPTED_BILL_TYPES = 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf'
export const MAX_BILL_MB = 15
export const MAX_BILL_FILES = 8

/** Problems with a set of chosen files before uploading; empty when they can be sent. */
export function uploadProblems(files: { name: string; size: number; type: string }[]): string[] {
  const out: string[] = []
  if (files.length === 0) out.push('Choose a photo or PDF of the bill.')
  if (files.length > MAX_BILL_FILES) out.push(`Upload up to ${MAX_BILL_FILES} pages at a time.`)
  for (const f of files) {
    const typeOk = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/.test(f.type) || /\.(jpe?g|png|webp|heic|heif|pdf)$/i.test(f.name)
    if (!typeOk) out.push(`${f.name} is not a photo or PDF.`)
    else if (f.size > MAX_BILL_MB * 1024 * 1024) out.push(`${f.name} is larger than ${MAX_BILL_MB} MB.`)
  }
  return out
}

/** The editable copy of a draft line; amounts are paise. `key` is stable for React across edits and new rows. */
export type DraftItem = BillItemInput & { key: string; variantName: string | null }

export function draftItems(bill: Pick<Bill, 'items'>): DraftItem[] {
  return bill.items.map((i) => ({
    key: `line-${i.line}`,
    line: i.line,
    description: i.description,
    hsn: i.hsn,
    qty: i.qty,
    unit: i.unit,
    unitCost: i.unitCost,
    mrp: i.mrp,
    sellingPrice: i.sellingPrice,
    discountPct: i.discountPct,
    taxPct: i.taxPct,
    amount: i.amount,
    variantId: i.variantId,
    updateMrp: i.updateMrp,
    updatePrice: i.updatePrice,
    cellConfidence: i.cellConfidence,
    variantName: i.variant ? `${i.variant.product.name} · ${i.variant.label}` : null,
  }))
}

/** A blank row with the next free line number. */
export function newDraftItem(items: Pick<DraftItem, 'line'>[]): DraftItem {
  const line = items.reduce((m, i) => Math.max(m, i.line), 0) + 1
  return {
    key: `line-${line}`,
    line,
    description: '',
    hsn: null,
    qty: 1,
    unit: null,
    unitCost: null,
    mrp: null,
    sellingPrice: null,
    discountPct: null,
    taxPct: null,
    amount: null,
    variantId: null,
    updateMrp: false,
    updatePrice: false,
    cellConfidence: null,
    variantName: null,
  }
}

export function toItemInput(item: DraftItem): BillItemInput {
  const { key, variantName, ...rest } = item
  void key
  void variantName
  return rest
}

/** What a line should cost: qty x rate less discount, plus tax. Null without a rate. */
export function expectedAmount(i: Pick<DraftItem, 'qty' | 'unitCost' | 'discountPct' | 'taxPct'>): number | null {
  if (i.unitCost === null) return null
  return Math.round(i.qty * i.unitCost * (1 - (i.discountPct ?? 0) / 100) * (1 + (i.taxPct ?? 0) / 100))
}

/** Whether a line's amount agrees with qty x rate (with or without tax), within 1.5% or ₹1. Null when not comparable. */
export function lineAddsUp(i: Pick<DraftItem, 'qty' | 'unitCost' | 'discountPct' | 'taxPct' | 'amount'>): boolean | null {
  if (i.unitCost === null || i.amount === null) return null
  const base = i.qty * i.unitCost * (1 - (i.discountPct ?? 0) / 100)
  const close = (x: number) => Math.abs(x - (i.amount as number)) <= Math.max(100, (i.amount as number) * 0.015)
  return close(base) || close(base * (1 + (i.taxPct ?? 0) / 100))
}

/** Sum of line amounts against the bill total (1% or ₹2 tolerance for round-off). */
export function totalsCheck(items: Pick<DraftItem, 'amount' | 'qty'>[], total: number | null) {
  const sum = items.reduce((a, i) => a + (i.amount ?? 0), 0)
  const units = items.reduce((a, i) => a + i.qty, 0)
  const diff = total === null ? null : total - sum
  const ok = diff === null ? null : Math.abs(diff) <= Math.max(200, (total ?? 0) * 0.01)
  return { sum, units, diff, ok }
}

/** Why the draft cannot be verified yet; empty when it can. */
export function verifyProblems(d: {
  supplierId: number | null
  newSupplierName?: string
  billNumber: string
  billDate: string
  locationId: number | null
  items: Pick<DraftItem, 'line' | 'variantId' | 'qty' | 'mrp' | 'sellingPrice' | 'updateMrp' | 'updatePrice'>[]
}): string[] {
  const out: string[] = []
  if (!d.supplierId && !d.newSupplierName?.trim()) out.push('Pick the supplier.')
  if (!d.billNumber.trim()) out.push('Enter the bill number.')
  if (!d.billDate) out.push('Enter the purchase date.')
  if (!d.locationId) out.push('Pick where the stock goes.')
  if (d.items.length === 0) out.push('Add at least one item.')
  const unmatched = d.items.filter((i) => !i.variantId).map((i) => i.line)
  if (unmatched.length) out.push(`Match line ${unmatched.join(', ')} to a product.`)
  for (const i of d.items) {
    if (i.qty < 1) out.push(`Line ${i.line}: quantity must be at least 1.`)
    if (i.updatePrice && i.sellingPrice === null) out.push(`Line ${i.line}: enter the selling price to update it.`)
    if (i.updateMrp && i.mrp === null) out.push(`Line ${i.line}: enter the MRP to update it.`)
    if (i.updateMrp && i.updatePrice && i.mrp !== null && i.sellingPrice !== null && i.sellingPrice > i.mrp) {
      out.push(`Line ${i.line}: selling price cannot be above MRP.`)
    }
  }
  return out
}
