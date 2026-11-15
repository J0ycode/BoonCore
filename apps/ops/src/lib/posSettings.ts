import { request } from './api.ts'

/** POS settings and per-shop quick items: GET/PUT /api/admin/pos/settings and /favourites. */
export type PosSettings = {
  maxLineDiscountPct: number
  maxBillDiscountPct: number
  roundOff: boolean
  /** Kiosk attendance (marking a colleague) asks for that colleague's PIN. */
  attendanceRequirePin: boolean
}
export type PosItem = { variantId: number; productName: string; label: string; sku: string; price: number; quantity: number }
export type PosShop = { id: number; name: string; code: string }

export const posSettingsQueryKey = ['ops', 'pos-settings'] as const

export const fetchPosSettings = async () => (await request<{ settings: PosSettings }>('GET', '/pos/settings')).settings
export const savePosSettings = async (s: PosSettings) => (await request<{ settings: PosSettings }>('PUT', '/pos/settings', s)).settings
export const fetchPosShops = async () => (await request<{ items: PosShop[] }>('GET', '/pos/shops')).items
export const fetchFavourites = async (locationId: number) =>
  (await request<{ items: PosItem[] }>('GET', `/pos/favourites?locationId=${locationId}`)).items
export const saveFavourites = async (locationId: number, variantIds: number[]) =>
  (await request<{ items: PosItem[] }>('PUT', '/pos/favourites', { locationId, variantIds })).items
export const searchPosProducts = async (locationId: number, q: string) =>
  (await request<{ items: PosItem[] }>('GET', `/pos/products?${new URLSearchParams({ locationId: String(locationId), q })}`)).items

/** Moves the item at `from` by `delta` places (up is -1), clamped to the list. */
export function moveItem<T>(list: T[], from: number, delta: number): T[] {
  const to = Math.min(list.length - 1, Math.max(0, from + delta))
  if (to === from) return list
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}
