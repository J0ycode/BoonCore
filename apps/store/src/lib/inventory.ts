import { request } from './api.ts'

export type Page<T> = { items: T[]; total: number; page: number; pageSize: number }

export type LocationType = 'WAREHOUSE' | 'STORE' | 'ONLINE'
export type Location = {
  id: number
  name: string
  code: string
  type: LocationType
  address: string | null
  phone: string | null
  /** Public shop page address: www.boonbaby.in/stores/<slug>. */
  slug: string | null
  /** Start of the shop's POS bill numbers: POSB1 gives POSB1-00001. The till refuses sales until it is set. */
  billPrefix: string | null
  active: boolean
  createdAt: string
}
export type LocationInput = Pick<Location, 'name' | 'code' | 'type' | 'address' | 'phone' | 'slug' | 'billPrefix' | 'active'>
export type LocationRef = { id: number; name: string; code: string }

export type VariantRef = { id: number; sku: string; label: string; product: { id: number; name: string } }
/** A search result asked for at a location: `available` is its stock there. */
export type StockedVariant = VariantRef & { available?: number }

export type InventoryLevel = {
  id: number
  quantity: number
  lowStockThreshold: number
  updatedAt: string
  location: LocationRef
  variant: VariantRef
}

export type MovementReason =
  | 'RECEIVE'
  | 'ADJUST'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'
  | 'ONLINE_ORDER'
  | 'ONLINE_RELEASE'
  | 'POS_SALE'
  | 'POS_RETURN'
  | 'ORDER_CANCEL'
  | 'STOCK_VERIFICATION'
  | 'PURCHASE_RETURN'
  | 'DAMAGED'

export const movementReasonLabels: Record<MovementReason, string> = {
  RECEIVE: 'Received',
  ADJUST: 'Adjusted',
  TRANSFER_OUT: 'Transfer out',
  TRANSFER_IN: 'Transfer in',
  ONLINE_ORDER: 'Online order',
  ONLINE_RELEASE: 'Online release',
  POS_SALE: 'POS sale',
  POS_RETURN: 'POS return',
  ORDER_CANCEL: 'Order cancelled',
  STOCK_VERIFICATION: 'Stock verification',
  PURCHASE_RETURN: 'Purchase return',
  DAMAGED: 'Damaged',
}

export type StockMovement = {
  id: number
  delta: number
  reason: MovementReason
  refType: string | null
  refId: number | null
  note: string | null
  createdAt: string
  location: LocationRef
  variant: VariantRef
  user: { id: number; name: string } | null
}

export type TransferStatus = 'DRAFT' | 'SENT' | 'RECEIVED' | 'CANCELLED'
export type TransferListItem = {
  id: number
  number: string
  status: TransferStatus
  note: string | null
  createdAt: string
  sentAt: string | null
  receivedAt: string | null
  cancelledAt: string | null
  fromLocation: LocationRef
  toLocation: LocationRef
  _count: { items: number }
}
export type Transfer = Omit<TransferListItem, '_count'> & {
  createdBy: { id: number; name: string }
  /** Set when a shop confirmed receipt on the POS; receivedQty below qty is a shortage explained by receiveNote. */
  receivedBy?: { id: number; name: string } | null
  receiveNote?: string | null
  request?: { id: number; number: string; type: 'SHOP_REQUEST' | 'RETURN_REQUEST' } | null
  items: { id: number; qty: number; receivedQty?: number | null; variant: VariantRef }[]
}
/** One source to one or more destinations; the API creates one draft transfer per destination. */
export type TransferInput = {
  fromLocationId: number
  note?: string
  destinations: { toLocationId: number; items: { variantId: number; qty: number }[] }[]
}
export type TransferAction = 'send' | 'receive' | 'cancel'

export type AdjustInput = {
  locationId: number
  variantId: number
  reason: 'RECEIVE' | 'ADJUST'
  note?: string
} & ({ delta: number; setTo?: never } | { setTo: number; delta?: never })

export const inventoryQueryKey = ['admin', 'inventory'] as const
export const locationsQueryKey = ['admin', 'inventory', 'locations'] as const
export const transferQueryKey = (id: number) => ['admin', 'inventory', 'transfers', id] as const

type Params = Record<string, string | number | boolean | undefined>

function withQuery(path: string, params: Params) {
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') qs.set(key, String(value))
  }
  const query = qs.toString()
  return query ? `${path}?${query}` : path
}

export const fetchLocations = async () => (await request<{ items: Location[] }>('GET', '/inventory/locations')).items
export const createLocation = (input: LocationInput) => request<Location>('POST', '/inventory/locations', input)
export const updateLocation = (id: number, input: LocationInput) =>
  request<Location>('PUT', `/inventory/locations/${id}`, input)

export type LevelParams = { locationId?: number; q?: string; lowStock?: boolean; page?: number; pageSize?: number }
export const fetchLevels = (params: LevelParams) =>
  request<Page<InventoryLevel>>('GET', withQuery('/inventory/levels', params))
export const fetchLowStock = (params: Omit<LevelParams, 'lowStock'>) =>
  request<Page<InventoryLevel>>('GET', withQuery('/inventory/low-stock', params))
export const updateThreshold = (levelId: number, lowStockThreshold: number) =>
  request<InventoryLevel>('PUT', `/inventory/levels/${levelId}/threshold`, { lowStockThreshold })
export const adjustStock = (input: AdjustInput) => request<InventoryLevel | null>('POST', '/inventory/adjust', input)

export const searchVariants = async (q: string, locationId?: number) =>
  (await request<{ items: StockedVariant[] }>('GET', withQuery('/inventory/variants', { q, locationId }))).items

export type MovementParams = {
  variantId?: number
  locationId?: number
  reason?: MovementReason
  page?: number
  pageSize?: number
}
export const fetchMovements = (params: MovementParams) =>
  request<Page<StockMovement>>('GET', withQuery('/inventory/movements', params))

export type TransferParams = { q?: string; status?: TransferStatus; page?: number; pageSize?: number }
export const fetchTransfers = (params: TransferParams) =>
  request<Page<TransferListItem>>('GET', withQuery('/inventory/transfers', params))
export const fetchTransfer = (id: number) => request<Transfer>('GET', `/inventory/transfers/${id}`)
export const createTransfers = (input: TransferInput) => request<Transfer[]>('POST', '/inventory/transfers', input)
export const advanceTransfer = (id: number, action: TransferAction) =>
  request<Transfer>('POST', `/inventory/transfers/${id}/${action}`)
