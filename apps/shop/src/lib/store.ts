import { useSyncExternalStore } from 'react'
import type { CartItem, CartVariant, WishlistItem } from './api.ts'

/** Per-line cap; the API enforces real stock once the customer logs in. */
export const MAX_QTY = 10

export const cartCount = (items: CartItem[]) => items.reduce((n, i) => n + i.qty, 0)
export const cartSubtotal = (items: CartItem[]) => items.reduce((n, i) => n + i.qty * i.variant.price, 0)

const maxFor = (v: CartVariant) => Math.min(MAX_QTY, v.stock ?? MAX_QTY)
const clamp = (qty: number, v: CartVariant) => Math.max(0, Math.min(Math.floor(qty), maxFor(v)))

export function addToCart(items: CartItem[], variant: CartVariant, qty = 1): CartItem[] {
  const existing = items.find((i) => i.variantId === variant.id)
  if (!existing) {
    const q = clamp(qty, variant)
    return q > 0 ? [...items, { variantId: variant.id, qty: q, variant }] : items
  }
  return setCartQty(items, variant.id, existing.qty + qty)
}

/** qty <= 0 removes the line. */
export function setCartQty(items: CartItem[], variantId: number, qty: number): CartItem[] {
  return items.flatMap((i) => {
    if (i.variantId !== variantId) return [i]
    const q = clamp(qty, i.variant)
    return q > 0 ? [{ ...i, qty: q }] : []
  })
}

export const removeFromCart = (items: CartItem[], variantId: number) => items.filter((i) => i.variantId !== variantId)

export function toggleWish(items: WishlistItem[], item: WishlistItem): WishlistItem[] {
  return items.some((i) => i.productId === item.productId)
    ? items.filter((i) => i.productId !== item.productId)
    : [...items, item]
}

type Store<T> = { get: () => T; set: (next: T) => void; subscribe: (cb: () => void) => () => void }

/** localStorage-backed store; storage errors (private mode, quota) degrade to in-memory. */
export function createLocalStore<T>(key: string, fallback: T, isValid: (v: unknown) => v is T): Store<T> {
  const listeners = new Set<() => void>()
  let raw: string | null | undefined
  let value = fallback
  let memory: T = fallback
  let broken = false

  const get = () => {
    if (broken) return memory
    let current: string | null
    try {
      current = localStorage.getItem(key)
    } catch {
      broken = true
      return memory
    }
    if (current !== raw) {
      raw = current
      try {
        const parsed: unknown = current === null ? fallback : JSON.parse(current)
        value = isValid(parsed) ? parsed : fallback
      } catch {
        value = fallback
      }
    }
    return value
  }

  const set = (next: T) => {
    memory = next
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      broken = true
    }
    listeners.forEach((l) => l())
  }

  const subscribe = (cb: () => void) => {
    listeners.add(cb)
    const onStorage = (e: StorageEvent) => e.key === key && cb()
    window.addEventListener('storage', onStorage)
    return () => {
      listeners.delete(cb)
      window.removeEventListener('storage', onStorage)
    }
  }

  return { get, set, subscribe }
}

const isArrayOf =
  <T,>(check: (v: Record<string, unknown>) => boolean) =>
  (v: unknown): v is T[] =>
    Array.isArray(v) && v.every((x) => typeof x === 'object' && x !== null && check(x as Record<string, unknown>))

export const guestCart = createLocalStore<CartItem[]>(
  'bb.cart',
  [],
  isArrayOf<CartItem>((x) => typeof x.variantId === 'number' && typeof x.qty === 'number' && typeof x.variant === 'object' && x.variant !== null),
)

export const guestWishlist = createLocalStore<WishlistItem[]>(
  'bb.wishlist',
  [],
  isArrayOf<WishlistItem>((x) => typeof x.productId === 'number' && typeof x.product === 'object' && x.product !== null),
)

export const useStore = <T,>(store: Store<T>) => useSyncExternalStore(store.subscribe, store.get, store.get)

type MergeApi = {
  mergeCart: (items: { variantId: number; qty: number }[]) => Promise<unknown>
  addWish: (productId: number) => Promise<unknown>
}

/**
 * Pushes guest cart/wishlist to the account after login. Each store is cleared only
 * when its upload succeeded, so a failed merge never loses the guest's items.
 */
export async function mergeGuest(api: MergeApi, cart: Store<CartItem[]> = guestCart, wishlist: Store<WishlistItem[]> = guestWishlist) {
  const cartItems = cart.get()
  const wishItems = wishlist.get()
  const [cartResult, ...wishResults] = await Promise.allSettled([
    cartItems.length > 0 ? api.mergeCart(cartItems.map(({ variantId, qty }) => ({ variantId, qty }))) : Promise.resolve(),
    ...wishItems.map((w) => api.addWish(w.productId)),
  ])
  if (cartResult.status === 'fulfilled') cart.set([])
  wishlist.set(wishItems.filter((_, i) => wishResults[i].status === 'rejected'))
}
