import { ApiError, request, type StaffUser } from './api.ts'

/** Purchase bills are owner/developer only; the API enforces the same rule (403 for STORE_STAFF and STAFF). */
export const canManagePurchases = (user: StaffUser) => user.role === 'OWNER' || user.role === 'DEVELOPER'

export type BillStatus = 'DRAFT' | 'VERIFIED' | 'DISCARDED'
export type PaymentStatus = 'PAID' | 'PARTIAL' | 'UNPAID'
export type PaymentInput = { status: PaymentStatus; amountPaid: number | null; dueDate: string | null }
/** Bill payment fields; null status means not recorded yet. */
type Payment = { paymentStatus: PaymentStatus | null; amountPaid: number | null; dueDate: string | null }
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
  /** Paise of goods sent back to the dealer; comes off what is owed. */
  returnedTotal: number
} & Payment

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
  /** In stock already: added from Add product with this bill linked, or when an older bill was verified. */
  received: boolean
  /** Units already sent back to the dealer on purchase returns. */
  returnedQty: number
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
  returnedTotal: number
  returns: { id: number; number: string; returnDate: string; reason: ReturnReason; total: number; createdAt: string; createdBy: { id: number; name: string } }[]
} & Payment

export type BillInput = {
  supplierId: number | null
  newSupplier?: SupplierInput
  billNumber: string | null
  billDate: string | null
  subtotal: number | null
  tax: number | null
  total: number | null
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
export const discardBill = async (id: number, reason: string) => (await request<{ bill: Bill }>('POST', `/purchase-bills/${id}/discard`, { reason })).bill
export const billFileUrl = (id: number, index: number) => `/api/admin/purchase-bills/${id}/files/${index}`
/** First-page thumbnail (authed, privately cached). Only for bills with `hasThumb`. */
export const billThumbUrl = (id: number) => `/api/admin/purchase-bills/${id}/thumb`
export const saveBillPayment = async (id: number, input: PaymentInput) => (await request<{ bill: Bill }>('PUT', `/purchase-bills/${id}/payment`, input)).bill
export const dueBillsQueryKey = ['store', 'purchase-bills', 'due'] as const
/** Bills not fully paid that are due within PAYMENT_ALERT_DAYS or overdue, soonest first. */
export const fetchDueBills = async () => (await fetchBillPage('?due=1&sort=dueDate&dir=asc&pageSize=50')).items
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

/** Matches the API: due-soon alerts start this many days before the due date. */
export const PAYMENT_ALERT_DAYS = 2
export const PAYMENT_LABEL: Record<PaymentStatus, string> = { PAID: 'Paid', PARTIAL: 'Partly paid', UNPAID: 'Not paid' }

/** Whole days from today (local) to a YYYY-MM-DD due date; negative when overdue. */
export function daysUntil(dueDate: string, today = new Date()) {
  const [y, m, d] = dueDate.slice(0, 10).split('-').map(Number)
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000)
}

export const dueLabel = (dueDate: string, today = new Date()) => {
  const n = daysUntil(dueDate, today)
  return n < 0 ? `Overdue by ${-n} day${n === -1 ? '' : 's'}` : n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : `Due in ${n} days`
}

export const STATUS_LABEL: Record<BillStatus, string> = { DRAFT: 'Saved', VERIFIED: 'Stock added', DISCARDED: 'Discarded' }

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

// ---------------------------------------------------------------- Purchase returns (debit notes)

export type ReturnReason = 'DAMAGED' | 'EXPIRED' | 'WRONG_ITEM' | 'EXCESS' | 'OTHER'
export const RETURN_REASONS: Record<ReturnReason, string> = {
  DAMAGED: 'Damaged',
  EXPIRED: 'Expired',
  WRONG_ITEM: 'Wrong item',
  EXCESS: 'Excess quantity',
  OTHER: 'Other',
}

export type PurchaseReturn = {
  id: number
  number: string
  /** Null when the goods went back without a bill. */
  billId: number | null
  returnDate: string
  reason: ReturnReason
  note: string | null
  subtotal: number
  tax: number
  total: number
  createdAt: string
  createdBy: { id: number; name: string }
  bill: { id: number; billNumber: string | null; billDate: string | null; total: number | null } | null
  supplier: { id: number; name: string; gstin: string | null; phone: string | null; address: string | null } | null
  items: {
    id: number
    qty: number
    subtotal: number
    tax: number
    /** Null for an extra product (not a bill line): `unitCost` and `taxPct` are then the entered values. */
    billItemId: number | null
    unitCost: number | null
    taxPct: number | null
    billItem: { line: number; description: string; hsn: string | null; unitCost: number | null; taxPct: number | null } | null
    variant: { id: number; sku: string; label: string; product: { name: string } }
    location: { id: number; name: string }
  }[]
}
/** A product sent back that is not a line on the bill (or on a return without a bill). `unitCost` is paise before tax. */
export type ReturnExtraInput = { variantId: number; locationId: number; qty: number; unitCost: number; taxPct: number }
export type ReturnInput = {
  billId: number | null
  supplierId?: number | null
  returnDate: string
  reason: ReturnReason
  note: string | null
  items: ({ billItemId: number; qty: number } | ReturnExtraInput)[]
}
export type ReturnFilters = { supplierId?: number; billNumber?: string; from?: string; to?: string; page?: number }

export const returnsQueryKey = ['store', 'purchase-returns'] as const
export const fetchReturns = (f: ReturnFilters) => request<Page<PurchaseReturn>>('GET', `/purchase-returns${qs(f)}`)
export const fetchReturn = async (id: number) => (await request<{ return: PurchaseReturn }>('GET', `/purchase-returns/${id}`)).return
/** Suggested unit cost (paise before tax) and tax % for a product: its last bill line, else its cost price. */
export const fetchVariantCost = (variantId: number) =>
  request<{ unitCost: number | null; taxPct: number | null }>('GET', `/purchase-returns/variant-cost/${variantId}`)
export const createReturn = async (input: ReturnInput) => (await request<{ return: PurchaseReturn }>('POST', '/purchase-returns', input)).return
