import { useQuery } from '@tanstack/react-query'
import { formatPrice, get } from './api.ts'

export type SocialNetwork = 'instagram' | 'facebook' | 'youtube' | 'x' | 'linkedin' | 'whatsappChannel'
/** Only the profiles that are set; each is an https URL on that network's own host (checked by the API). */
export type SocialProfiles = Partial<Record<SocialNetwork, string>>

/** Footer order and link text. */
export const SOCIAL_LABELS: [SocialNetwork, string][] = [
  ['instagram', 'Instagram'],
  ['facebook', 'Facebook'],
  ['youtube', 'YouTube'],
  ['x', 'X'],
  ['linkedin', 'LinkedIn'],
  ['whatsappChannel', 'WhatsApp channel'],
]

/** GET /api/settings/public. whatsappNumber is digits with country code (e.g. 919876543210), or null when unset. */
export type PublicSettings = {
  whatsappNumber: string | null
  freeDeliveryThresholdPaise: number
  deliveryFeePaise: number
  social: SocialProfiles
  /** Extra sign-in options, each true only once configured on the server (Google keys; SMTP for email codes). */
  login: { google: boolean; email: boolean; whatsapp?: boolean; otp?: boolean }
}

/** The API's own defaults, shown only until the live values load. */
export const DEFAULT_PUBLIC_SETTINGS: PublicSettings = { whatsappNumber: null, freeDeliveryThresholdPaise: 199_900, deliveryFeePaise: 4_900, social: {}, login: { google: false, email: false } }

export function usePublicSettings(): PublicSettings {
  const { data } = useQuery({
    queryKey: ['settings', 'public'],
    queryFn: () => get<PublicSettings>('/settings/public'),
    staleTime: 5 * 60_000,
  })
  return data ?? DEFAULT_PUBLIC_SETTINGS
}

/** "Free delivery on orders of ₹1,999+" with the live threshold. */
export const freeDeliveryCopy = (thresholdPaise: number) => `Free delivery on orders of ${formatPrice(thresholdPaise)}+`

/** wa.me chat link prefilled with the page the customer is looking at. */
export function whatsappLink(number: string, pageUrl: string) {
  const text = `Hi Boon Baby, I have a question about this page: ${pageUrl}`
  return `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`
}

/** Amount still needed for free delivery and progress 0-1, on the subtotal after any known discount. */
export function freeDeliveryProgress(subtotalPaise: number, discountPaise: number, thresholdPaise: number) {
  const net = Math.max(0, subtotalPaise - discountPaise)
  if (thresholdPaise <= 0) return { remaining: 0, progress: 1 }
  return { remaining: Math.max(0, thresholdPaise - net), progress: Math.min(1, net / thresholdPaise) }
}
