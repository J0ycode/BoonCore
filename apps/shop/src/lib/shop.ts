import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { ApiError, request, type Address, type Cart, type CartVariant, type Customer, type Wishlist, type WishlistItem } from './api.ts'
import { addToCart, guestCart, guestWishlist, mergeGuest, removeFromCart, setCartQty, toggleWish, useStore } from './store.ts'

export const useMe = () =>
  useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return (await request<{ customer: Customer }>('GET', '/auth/me')).customer
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null
        throw err
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  })

/** Phone + name sign-in (no code). The session it creates is limited; see Customer.limited. */
export async function phoneLogin(qc: QueryClient, name: string, phone: string) {
  const { customer } = await request<{ customer: Customer }>('POST', '/auth/phone-login', { name, phone })
  return afterLogin(qc, customer)
}

export const requestOtp = (name: string, phone: string) =>
  request<{ ok: true; cooldownSeconds: number }>('POST', '/auth/request-otp', { name, phone })

export async function verifyOtp(qc: QueryClient, phone: string, otp: string) {
  const { customer } = await request<{ customer: Customer }>('POST', '/auth/verify-otp', { phone, otp })
  return afterLogin(qc, customer)
}

export type WhatsAppChallenge = { id: string; secret: string; code: string; expiresAt: string; link: string; qr: string[] }
export type WhatsAppStatus = 'pending' | 'awaiting_confirm' | 'verified' | 'denied' | 'failed' | 'expired' | 'mismatch' | 'used'

export const startWhatsAppLogin = (name: string, phone: string) =>
  request<WhatsAppChallenge>('POST', '/auth/whatsapp/challenge', { name, phone })

/** One poll. The secret goes in a header (never the URL) so only this browser can claim the login. */
export async function pollWhatsAppLogin(qc: QueryClient, c: WhatsAppChallenge, signal?: AbortSignal): Promise<WhatsAppStatus> {
  const res = await request<{ status: WhatsAppStatus; customer?: Customer }>('GET', `/auth/whatsapp/challenge/${c.id}`, undefined, signal, {
    'X-Challenge-Secret': c.secret,
  })
  if (res.status === 'verified' && res.customer) await afterLogin(qc, res.customer)
  return res.status
}

export const requestEmailCode = (email: string) =>
  request<{ ok: true; cooldownSeconds: number }>('POST', '/auth/email/request', { email })

export async function verifyEmailCode(qc: QueryClient, email: string, code: string) {
  const { customer } = await request<{ customer: Customer }>('POST', '/auth/email/verify', { email, code })
  return afterLogin(qc, customer)
}

/** Full-page link: the API redirects to Google and back to `returnTo` with ?login=google added. */
export function googleLoginHref(returnTo: string) {
  const back = new URL(returnTo, window.location.origin)
  back.searchParams.delete('login_error')
  back.searchParams.set('login', 'google')
  return `/api/auth/google/start?returnTo=${encodeURIComponent(`${back.pathname}${back.search}`)}`
}

/** Moves the guest cart and wishlist into the account that just signed in. */
export async function afterLogin(qc: QueryClient, customer: Customer | null) {
  await mergeGuest({
    mergeCart: (items) => request<Cart>('POST', '/cart/merge', { items }),
    addWish: (productId) => request<void>('POST', '/wishlist', { productId }),
  })
  qc.setQueryData(['me'], customer)
  await qc.invalidateQueries({ queryKey: ['cart'] })
  await qc.invalidateQueries({ queryKey: ['wishlist'] })
  return customer
}

export function useLogout() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => request<void>('POST', '/auth/logout'),
    onSuccess: () => {
      qc.setQueryData(['me'], null)
      qc.removeQueries({ queryKey: ['cart'] })
      qc.removeQueries({ queryKey: ['wishlist'] })
      qc.removeQueries({ queryKey: ['addresses'] })
    },
  })
}

/** Guest cart lives in localStorage; a logged-in cart lives on the API. */
export function useCart() {
  const qc = useQueryClient()
  const me = useMe()
  const loggedIn = !!me.data
  const guest = useStore(guestCart)
  const remote = useQuery({ queryKey: ['cart'], queryFn: () => request<Cart>('GET', '/cart'), enabled: loggedIn })
  const remoteItems = remote.data?.items

  const write = useMutation({
    mutationFn: ({ variantId, qty }: { variantId: number; qty: number }) =>
      qty > 0
        ? request<Cart>('PUT', `/cart/items/${variantId}`, { qty })
        : request<Cart>('DELETE', `/cart/items/${variantId}`),
    onSuccess: (cart) => qc.setQueryData(['cart'], cart),
  })

  const items = loggedIn ? (remoteItems ?? []) : guest

  const setQty = (variantId: number, qty: number) => {
    if (loggedIn) return write.mutateAsync({ variantId, qty })
    guestCart.set(qty > 0 ? setCartQty(guest, variantId, qty) : removeFromCart(guest, variantId))
    return Promise.resolve()
  }

  const add = (variant: CartVariant, qty = 1) => {
    if (loggedIn) {
      const current = remoteItems?.find((i) => i.variantId === variant.id)?.qty ?? 0
      return write.mutateAsync({ variantId: variant.id, qty: current + qty })
    }
    guestCart.set(addToCart(guest, variant, qty))
    return Promise.resolve()
  }

  return {
    items,
    isPending: me.isPending || (loggedIn && remote.isPending),
    isError: me.isError || remote.isError,
    isSaving: write.isPending,
    add,
    setQty,
    remove: (variantId: number) => setQty(variantId, 0),
  }
}

export function useWishlist() {
  const qc = useQueryClient()
  const me = useMe()
  const loggedIn = !!me.data
  const guest = useStore(guestWishlist)
  const remote = useQuery({ queryKey: ['wishlist'], queryFn: () => request<Wishlist>('GET', '/wishlist'), enabled: loggedIn })
  const items = loggedIn ? (remote.data?.items ?? []) : guest

  const write = useMutation({
    mutationFn: ({ productId, on }: { productId: number; on: boolean }) =>
      on ? request<void>('POST', '/wishlist', { productId }) : request<void>('DELETE', `/wishlist/${productId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['wishlist'] }),
  })

  const has = (productId: number) => items.some((i) => i.productId === productId)
  const toggle = (item: WishlistItem) => {
    if (loggedIn) return write.mutateAsync({ productId: item.productId, on: !has(item.productId) })
    guestWishlist.set(toggleWish(guest, item))
    return Promise.resolve()
  }

  return {
    items,
    isPending: me.isPending || (loggedIn && remote.isPending),
    isError: me.isError || remote.isError,
    has,
    toggle,
  }
}

export type AddressInput = Omit<Address, 'id'>

export function useAddresses(enabled: boolean) {
  const qc = useQueryClient()
  const list = useQuery({
    queryKey: ['addresses'],
    queryFn: async () => (await request<{ addresses: Address[] }>('GET', '/addresses')).addresses,
    enabled,
  })
  const refresh = () => qc.invalidateQueries({ queryKey: ['addresses'] })
  const save = useMutation({
    mutationFn: ({ id, input }: { id?: number; input: AddressInput }) =>
      id === undefined
        ? request<{ address: Address }>('POST', '/addresses', input)
        : request<{ address: Address }>('PATCH', `/addresses/${id}`, input),
    onSuccess: refresh,
  })
  const remove = useMutation({ mutationFn: (id: number) => request<void>('DELETE', `/addresses/${id}`), onSuccess: refresh })
  return { list, save, remove }
}
