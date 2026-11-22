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

export type Receipt = {
  brand: string
  orderNo: string
  createdAt: string
  /** Last IST day (YYYY-MM-DD) staff may take a return or exchange; owners have no limit. */
  returnBy: string
  shop: Shop
  cashierName: string
  assistedByName: string | null
  approverName: string | null
  customer: { name: string; phone: string } | null
  items: { id: number; productName: string; variantLabel: string; sku: string; price: number; mrp: number; qty: number; lineDiscount: number; returnedQty: number }[]
  subtotal: number
  discount: number
  roundOff: number
  total: number
  exchangeCredit: number
  /** Boon Credits used (and the paise they took off), earned by this bill, and the customer's balance now. */
  creditsRedeemed?: number
  creditDiscount?: number
  creditsEarned?: number
  creditBalance?: number | null
  exchangedFrom: string | null
  /** Exchange bills: the return applied to this bill. netReturn is what was paid for the returned units. */
  exchangeReturn: {
    returnValue: number
    discountTakenBack: number
    roundOff: number
    netReturn: number
    /** Cash paid back for items damaged when bought. Missing on bills from older servers. */
    damagedRefund?: number
  } | null
  payments: { method: PaymentMethod | null; amount: number; reference: string | null }[]
  cashTendered: number
  changeGiven: number
  returns: {
    number: string
    createdAt: string
    refundMethod: PaymentMethod
    refundAmount: number
    /** Price of the returned units before discounts; refundAmount = returnValue - discountTakenBack + roundOff. */
    returnValue: number
    discountTakenBack: number
    roundOff: number
    exchangeAmount: number
    /** Damaged when bought, refunded in cash. Missing on bills from older servers. */
    damaged?: boolean
    refundReference: string | null
    reason: string | null
    items: { orderItemId: number; qty: number; amount: number; discountShare: number; condition: ReturnCondition }[]
  }[]
}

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
}
export type CashInput = { locationId: number; type: CashType; category: string; amount: number; note?: string }
/** The last closed day's counted cash, offered as the next day's float. */
export type FloatSuggestion = { amount: number; fromDay: string; counted: boolean }
export type OpenInput = { openingFloat?: number; floatSource: 'CARRIED' | 'MANUAL'; overrideReason?: string }

export type DayReport = {
  shop: Shop
  brand: string
  report: DayTotals & { roundOff: number; exchangeCredit: number }
  cashEntries: CashEntry[]
  opened: DayOpen | null
  closed: DayClose | null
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

export type StaffOption = { id: number; name: string; role: string }
export const fetchStaffOptions = async () => (await request<{ items: StaffOption[] }>('GET', '/pos/staff-options')).items

export const createSale = (input: SaleInput) => request<SaleResult>('POST', '/pos/sales', input)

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

/** "919876543210" → "+91 98765 43210"; other lengths are shown as +digits. */
export function formatWhatsapp(digits: string): string {
  return digits.length === 12 && digits.startsWith('91') ? `+91 ${digits.slice(2, 7)} ${digits.slice(7)}` : `+${digits}`
}
