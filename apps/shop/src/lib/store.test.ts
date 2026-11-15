import { describe, expect, it, vi } from 'vitest'
import type { CartItem, CartVariant, WishlistItem } from './api.ts'
import { MAX_QTY, addToCart, cartCount, cartSubtotal, createLocalStore, mergeGuest, removeFromCart, setCartQty, toggleWish } from './store.ts'

const variant = (id: number, price = 500_00, stock: number | null = null): CartVariant => ({
  id,
  sku: `SKU-${id}`,
  size: '0-3 Months',
  price,
  mrp: price,
  stock,
  product: { id: 100 + id, slug: `p-${id}`, name: `Product ${id}`, image: null },
})

const wish = (productId: number): WishlistItem => ({
  productId,
  product: { id: productId, slug: `p-${productId}`, name: `Product ${productId}`, price: 100_00, mrp: 100_00, image: null },
})

const anyArray = <T,>(v: unknown): v is T[] => Array.isArray(v)

describe('guest cart', () => {
  it('adds a new line and increments an existing one', () => {
    let items = addToCart([], variant(1))
    items = addToCart(items, variant(1), 2)
    items = addToCart(items, variant(2))
    expect(items.map((i) => [i.variantId, i.qty])).toEqual([[1, 3], [2, 1]])
    expect(cartCount(items)).toBe(4)
    expect(cartSubtotal(items)).toBe(4 * 500_00)
  })

  it('caps quantity at MAX_QTY and at known stock', () => {
    expect(addToCart([], variant(1), 50)[0].qty).toBe(MAX_QTY)
    const items = addToCart([], variant(2, 100_00, 3), 2)
    expect(setCartQty(items, 2, 9)[0].qty).toBe(3)
  })

  it('removes a line when qty drops to zero, or explicitly', () => {
    const items: CartItem[] = addToCart(addToCart([], variant(1)), variant(2))
    expect(setCartQty(items, 1, 0).map((i) => i.variantId)).toEqual([2])
    expect(removeFromCart(items, 2).map((i) => i.variantId)).toEqual([1])
  })

  it('does not add an out-of-stock variant', () => {
    expect(addToCart([], variant(1, 100_00, 0))).toEqual([])
  })
})

describe('guest wishlist', () => {
  it('toggles items on and off', () => {
    const on = toggleWish([], wish(5))
    expect(on.map((i) => i.productId)).toEqual([5])
    expect(toggleWish(on, wish(5))).toEqual([])
  })
})

describe('createLocalStore', () => {
  it('falls back to in-memory storage when localStorage is unavailable', () => {
    const store = createLocalStore<number[]>('t', [], anyArray)
    store.set([1, 2])
    expect(store.get()).toEqual([1, 2])
  })
})

describe('mergeGuest', () => {
  const stores = () => ({
    cart: createLocalStore<CartItem[]>('c', [], anyArray),
    wishlist: createLocalStore<WishlistItem[]>('w', [], anyArray),
  })

  it('posts guest cart lines as {variantId, qty}, adds each wish, then clears both', async () => {
    const { cart, wishlist } = stores()
    cart.set(addToCart(addToCart([], variant(1), 2), variant(2)))
    wishlist.set([wish(7), wish(8)])
    const api = { mergeCart: vi.fn().mockResolvedValue({}), addWish: vi.fn().mockResolvedValue(undefined) }

    await mergeGuest(api, cart, wishlist)

    expect(api.mergeCart).toHaveBeenCalledWith([{ variantId: 1, qty: 2 }, { variantId: 2, qty: 1 }])
    expect(api.addWish.mock.calls).toEqual([[7], [8]])
    expect(cart.get()).toEqual([])
    expect(wishlist.get()).toEqual([])
  })

  it('skips the cart call when the guest cart is empty', async () => {
    const { cart, wishlist } = stores()
    const api = { mergeCart: vi.fn(), addWish: vi.fn() }
    await mergeGuest(api, cart, wishlist)
    expect(api.mergeCart).not.toHaveBeenCalled()
  })

  it('keeps guest data whose upload failed', async () => {
    const { cart, wishlist } = stores()
    cart.set(addToCart([], variant(1)))
    wishlist.set([wish(7), wish(8)])
    const api = {
      mergeCart: vi.fn().mockRejectedValue(new Error('down')),
      addWish: vi.fn((id: number) => (id === 8 ? Promise.reject(new Error('down')) : Promise.resolve())),
    }

    await mergeGuest(api, cart, wishlist)

    expect(cart.get()).toHaveLength(1)
    expect(wishlist.get().map((w) => w.productId)).toEqual([8])
  })
})
