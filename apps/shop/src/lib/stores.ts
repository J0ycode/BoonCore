import { useQuery } from '@tanstack/react-query'
import { ApiError, get } from './api.ts'

/** GET /api/stores: real shops only (active, with an address). Map URLs are Google Maps links, no API key. */
export type Store = {
  slug: string
  name: string
  address: string
  town: string | null
  phone: string | null
  description: string
  mapsUrl: string
  directionsUrl: string
  embedUrl: string
}

/** Shared opening hours (ops setting brand.openingHours), already parsed by the API. */
export type OpeningHours = { dayOfWeek: string[]; opens: string; closes: string }[]

export const useStores = () =>
  useQuery({ queryKey: ['stores'], queryFn: () => get<{ stores: Store[]; hours: OpeningHours }>('/stores'), staleTime: 5 * 60_000 })

export const useStore = (slug: string) =>
  useQuery({
    queryKey: ['stores', slug],
    queryFn: () => get<{ store: Store; hours: OpeningHours }>(`/stores/${encodeURIComponent(slug)}`),
    staleTime: 5 * 60_000,
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 1,
  })

/** "Monday – Saturday" or "Sunday". */
export function dayRange(days: string[]) {
  return days.length > 1 ? `${days[0]} – ${days[days.length - 1]}` : (days[0] ?? '')
}

/** "09:30" → "9:30 am". */
export function clockTime(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  if (h === 24 && m === 0) return 'midnight'
  const suffix = h >= 12 && h < 24 ? 'pm' : 'am'
  const hour = h % 12 === 0 ? 12 : h % 12
  return `${hour}:${String(m).padStart(2, '0')} ${suffix}`
}

/** tel: link for a stored number ("9876543210" or "+919876543210"). */
export const telHref = (phone: string) => {
  const digits = phone.replace(/\D/g, '')
  return `tel:${digits.length === 10 ? `+91${digits}` : `+${digits}`}`
}
