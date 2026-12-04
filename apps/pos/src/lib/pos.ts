import type { ReceiptData } from '@boon/ui'
import { request } from './api.ts'

export type PaymentMethod = 'CASH' | 'CARD' | 'UPI'
export const paymentMethods: { value: PaymentMethod; label: string }[] = [
  { value: 'CASH', label: 'Cash' },
  { value: 'CARD', label: 'Card' },
  { value: 'UPI', label: 'UPI' },
]
export const methodLabel = (m: PaymentMethod | null) => paymentMethods.find((x) => x.value === m)?.label ?? '—'

/** billPrefix starts the shop's bill numbers (POSB1 gives POSB1-00001); null means sales are refused until it is set. */
export type Shop = { id: number; name: string; code: string; address: string | null; phone: string | null; billPrefix: string | null }

export type ProductHit = {
  variantId: number
  productName: string
  category: string
  label: string
  sku: string
  barcode: string | null
  price: number
  mrp: number
  imageUrl: string | null
  quantity: number
}

export type Customer = {
  id: number
  name: string
  phone: string
  billCount: number
  shopVisits: number
  onlineOrders: number
  lastVisit: { at: string; shop: string } | null
  totalSpend: number
  recent: { orderNo: string; createdAt: string; total: number; channel: string }[]
  /** Boon Credits balance and the soonest expiry. Missing from older servers. */
  credits?: { balance: number; nextExpiry: { credits: number; at: string } | null }
}

export type Approval = { username: string; password: string }

export type SaleInput = {
  locationId: number
  lines: { variantId: number; qty: number; unitPrice?: number }[]
  discount?: { type: 'FLAT' | 'PERCENT'; value: number }
  customer?: { phone: string; name?: string }
  /** Boon Credits to spend; the API checks the balance and the Rs 2000 minimum. */
  credits?: number
  payments: { method: PaymentMethod; amount: number; reference?: string }[]
  cashTendered?: number
  approval?: Approval
  /** Staff member who helped the customer; omitted when the cashier billed alone. */
  assistedById?: number
}

/** RESTOCK: unused items, back into stock. DAMAGED: damaged when bought, recorded only and refunded in cash. */
export type ReturnCondition = 'RESTOCK' | 'DAMAGED'
/**
 * Returns are exchange only, no refunds. Unused items need `unusedConfirmed`. A return ticked `damaged` (damaged when
 * bought, with a reason of at least 5 characters) may stand alone and is refunded in cash; the API enforces both.
 */
export type ReturnInput =
  | { lines: { orderItemId: number; qty: number }[]; damaged?: false; unusedConfirmed: true; reason?: string; discountTakeBack: number }
  | { lines: { orderItemId: number; qty: number }[]; damaged: true; reason: string; discountTakeBack: number }

export type PosSettings = { maxLineDiscountPct: number; maxBillDiscountPct: number; roundOff: boolean }

/** A bill as GET /pos/sales/:orderNo returns it; shared with ops (see @boon/ui receipt.ts). */
export type Receipt = ReceiptData

export type SaleRow = {
  orderNo: string
  createdAt: string
  total: number
  itemCount: number
  customer: { name: string; phone: string } | null
  methods: PaymentMethod[]
  refunded: number
  cashierName: string | null
  assistedByName: string | null
  editedAt: string | null
  editedByName: string | null
  /** Whether the bill can be edited now (no time limit). */
  editable: boolean
}

export type DayTotals = {
  locationId: number
  day: string
  saleCount: number
  grossSales: number
  discounts: number
  netSales: number
  cashSales: number
  cardSales: number
  upiSales: number
  returnCount: number
  refunds: number
  /** Sale bills of the day, cancelled ones left out; return slips are not counted. */
  billCount: number
  /** Sold bill totals minus the day's refunds. */
  netAfterReturns: number
  cashRefunds: number
  cardRefunds: number
  upiRefunds: number
  cashInDrawer: number
  openingFloat: number
  expectedCash: number
  expensesTotal: number
  withdrawalsTotal: number
  payInsTotal: number
}

/** Note counts by face value in rupees, plus the coin total in paise. */
export type Denominations = Record<'500' | '200' | '100' | '50' | '20' | '10', number> & { coins: number }
export const NOTE_VALUES = ['500', '200', '100', '50', '20', '10'] as const

/** Counted cash in paise. */
export const countDenominations = (d: Denominations) =>
  NOTE_VALUES.reduce((sum, note) => sum + Number(note) * 100 * d[note], 0) + d.coins

export type DayClose = DayTotals & {
  id: number
  note: string | null
  /** Tally saves today; the last one's count, denominations and note are kept. */
  saveCount: number
  lastSavedByName: string | null
  lastSavedAt: string | null
  /** Set once the day closed automatically after midnight; the day is read-only from then on. */
  finalizedAt: string | null
  /** Closed without any tally saved. */
  noTally: boolean
  countedCash: number | null
  variance: number | null
  denominations: Denominations | null
}
export type DayOpen = {
  openingFloat: number
  floatSource: 'CARRIED' | 'MANUAL'
  carriedFromDay: string | null
  overrideReason: string | null
  openedByName: string
  openedAt: string
}

export type CashType = 'EXPENSE' | 'WITHDRAWAL' | 'PAY_IN'
export type CashEntry = {
  id: number
  day: string
  type: CashType
  category: string
  categoryLabel: string
  amount: number
  note: string | null
  createdById: number
  createdByName: string
  approverName: string | null
  createdAt: string
  voidedAt: string | null
  voidedByName: string | null
  voidReason: string | null
  editedAt: string | null
  editedByName: string | null
  /** Ms of the 60-minute edit window left when loaded; 0 when the entry cannot be edited. */
  editMsLeft: number
}
export type CashInput = { locationId: number; type: CashType; category: string; amount: number; note?: string }
/** The last closed day's counted cash, offered as the next day's float. */
export type FloatSuggestion = { amount: number; fromDay: string; counted: boolean }
/** One tally save of a day, kept as history. */
export type TallySave = {
  id: number
  expectedCash: number
  countedCash: number | null
  variance: number | null
  denominations: Denominations | null
  note: string | null
  savedByName: string
  savedAt: string
}
export type OpenInput = { openingFloat?: number; floatSource: 'CARRIED' | 'MANUAL'; overrideReason?: string }

export type DayReport = {
  shop: Shop
  brand: string
  report: DayTotals & { roundOff: number; exchangeCredit: number }
  cashEntries: CashEntry[]
  opened: DayOpen | null
  closed: DayClose | null
  /** Every tally save of the day, newest first. */
  tallySaves: TallySave[]
  /** The last counted close of the most recent earlier day of this shop; null when there is none. */
  previousClose: PreviousClose | null
}

export type PreviousClose = {
  day: string
  countedCash: number
  expectedCash: number
  variance: number | null
  denominations: Denominations | null
  note: string | null
  lastSavedByName: string | null
  lastSavedAt: string | null
  finalizedAt: string | null
}

export type SaleResult = { orderNo: string; total: number; roundOff: number; changeGiven: number; approverName: string | null }
export type ExchangeResult = {
  returnNumber: string
  orderNo: string
  returnedValue: number
  total: number
  netPayable: number
  netRefund: number
  changeGiven: number
  receipt: Receipt
}

const qs = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') search.set(k, String(v))
  return search.toString()
}

export const fetchShops = async () => (await request<{ items: Shop[] }>('GET', '/pos/shops')).items

export const searchProducts = (locationId: number, q: string) =>
  request<{ items: ProductHit[]; exactVariantId: number | null }>('GET', `/pos/products?${qs({ locationId, q })}`)

export const findCustomer = async (phone: string) =>
  (await request<{ customer: Customer | null }>('GET', `/pos/customers?${qs({ phone })}`)).customer

/** staffCode: the two-digit number printed on bills ("Billed: 0307"); null for accounts without one. */
export type StaffOption = { id: number; name: string; role: string; staffCode: string | null }
export const fetchStaffOptions = async () => (await request<{ items: StaffOption[] }>('GET', '/pos/staff-options')).items

export const createSale = (input: SaleInput) => request<SaleResult>('POST', '/pos/sales', input)

/** A bill as the edit screen loads it (GET /pos/sales/:orderNo/edit). discount is the bill discount in paise. */
export type SaleForEdit = {
  orderNo: string
  createdAt: string
  editable: boolean
  blockedReason: string | null
  /** The bill's day is already closed; the saved close stays, the live day report follows the edit. */
  dayClosed: boolean
  lines: (ProductHit & { qty: number; unitPrice: number })[]
  discount: number
  customer: { name: string; phone: string } | null
  creditsRedeemed: number
  creditsEarned: number
  payments: { method: PaymentMethod; amount: number; reference: string | null }[]
  cashTendered: number
  cashierId: number
  cashierName: string
  assistedById: number | null
}
/** The edited bill as a whole, at its own shop; cashierId changes who billed it. */
export type EditSaleInput = Omit<SaleInput, 'locationId'> & { cashierId?: number }
export const fetchSaleForEdit = (orderNo: string) => request<SaleForEdit>('GET', `/pos/sales/${encodeURIComponent(orderNo)}/edit`)
export const editSale = (orderNo: string, input: EditSaleInput) =>
  request<SaleResult>('PUT', `/pos/sales/${encodeURIComponent(orderNo)}`, input)

/** Whole minutes of an edit window left at `now`, given the ms left when the data loaded at `loadedAt`. */
export const editMinutesLeft = (msLeft: number, loadedAt: number, now = Date.now()) =>
  Math.max(0, Math.ceil((loadedAt + msLeft - now) / 60_000))

export type SalesFilter = { day?: string; q?: string; method?: PaymentMethod; returned?: boolean }
export const fetchSales = async (locationId: number, { day, q, method, returned }: SalesFilter = {}) =>
  (await request<{ items: SaleRow[] }>('GET', `/pos/sales?${qs({ locationId, day, q, method, returned: returned ? '1' : undefined })}`)).items

export const fetchReceipt = (orderNo: string) =>
  request<Receipt>('GET', `/pos/sales/${encodeURIComponent(orderNo)}/receipt`)

export const createReturn = (orderNo: string, input: ReturnInput) =>
  request<{ number: string; receipt: Receipt }>('POST', `/pos/sales/${encodeURIComponent(orderNo)}/returns`, input)

export const createExchange = (orderNo: string, input: ReturnInput & { sale: SaleInput }) =>
  request<ExchangeResult>('POST', `/pos/sales/${encodeURIComponent(orderNo)}/exchange`, input)

export const fetchDay = (locationId: number, day?: string) => request<DayReport>('GET', `/pos/day?${qs({ locationId, day })}`)

export const openDay = (locationId: number, day: string, input: OpenInput) =>
  request<DayReport>('POST', '/pos/day/open', { locationId, day, ...input })

export const fetchOpeningSuggestion = (locationId: number, day: string) =>
  request<{ day: string; suggestion: FloatSuggestion | null; opened: DayOpen | null }>('GET', `/pos/day/opening-suggestion?${qs({ locationId, day })}`)

export const addCashEntry = (input: CashInput) => request<{ entry: CashEntry }>('POST', '/pos/cash', input)

export type CashEditInput = { category: string; amount: number; note?: string }
export const editCashEntry = (id: number, input: CashEditInput) => request<{ entry: CashEntry }>('PUT', `/pos/cash/${id}`, input)

export const voidCashEntry = (id: number, reason: string) => request<{ entry: CashEntry }>('POST', `/pos/cash/${id}/void`, { reason })

export const saveTally = (locationId: number, day: string, note?: string, denominations?: Denominations) =>
  request<DayReport>('POST', '/pos/day/tally', { locationId, day, note, denominations })

/** nextBillNo previews the shop's next bill number; null when the shop has no bill prefix. */
export const fetchSettings = (locationId: number) =>
  request<{ settings: PosSettings; nextBillNo: string | null }>('GET', `/pos/settings?${qs({ locationId })}`)

export const fetchFavourites = async (locationId: number) =>
  (await request<{ items: ProductHit[] }>('GET', `/pos/favourites?${qs({ locationId })}`)).items

export const shopsQueryKey = ['pos', 'shops'] as const
export const settingsQueryKey = ['pos', 'settings'] as const

const istDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' })
/** Today's date in India as YYYY-MM-DD. */
export const todayIst = () => istDay.format(new Date())

/** Shop staff see bills from today and the 6 days before (the API clamps the same way). */
export const LIMITED_SALES_DAYS = 7
/** The first day a shop staff member may see, as YYYY-MM-DD. */
export const salesWindowStart = (today = todayIst()) => {
  const d = new Date(`${today}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - (LIMITED_SALES_DAYS - 1))
  return d.toISOString().slice(0, 10)
}

const istDateTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
export const formatIst = (iso: string) => istDateTime.format(new Date(iso))
const istTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', timeStyle: 'short' })
export const formatIstTime = (iso: string) => istTime.format(new Date(iso))

/** The public settings the receipt footer uses. Served at /api/settings/public (outside /api/admin), no auth needed. */
export type PublicSettings = { whatsappNumber: string | null }

async function fetchPublicSettings(): Promise<PublicSettings> {
  const res = await fetch('/api/settings/public', { credentials: 'same-origin' })
  if (!res.ok) throw new Error('Could not load the shop settings.')
  const data = (await res.json()) as Partial<PublicSettings>
  return { whatsappNumber: data.whatsappNumber ?? null }
}

/** Shared by the receipt and the start-up prefetch, so the first printed receipt already has the footer. */
export const publicSettingsQuery = { queryKey: ['settings', 'public'], queryFn: fetchPublicSettings, staleTime: 5 * 60_000 }

export { formatWhatsapp } from '@boon/ui'
