import { describe, expect, it } from 'vitest'
import { freeDeliveryCopy, freeDeliveryProgress, whatsappLink } from './settings.ts'

describe('public settings helpers', () => {
  it('formats the free-delivery copy from the live threshold', () => {
    expect(freeDeliveryCopy(199_900)).toBe('Free delivery on orders of ₹1,999+')
    expect(freeDeliveryCopy(99_900)).toBe('Free delivery on orders of ₹999+')
  })

  it('prefills the WhatsApp chat with the page URL', () => {
    const link = whatsappLink('91 98765-43210', 'https://www.boonbaby.in/p/romper?size=0-3')
    expect(link.startsWith('https://wa.me/919876543210?text=')).toBe(true)
    expect(decodeURIComponent(link.split('text=')[1])).toContain('https://www.boonbaby.in/p/romper?size=0-3')
  })

  it('measures free-delivery progress after discounts', () => {
    expect(freeDeliveryProgress(150_000, 0, 200_000)).toEqual({ remaining: 50_000, progress: 0.75 })
    expect(freeDeliveryProgress(210_000, 20_000, 200_000)).toEqual({ remaining: 10_000, progress: 0.95 })
    expect(freeDeliveryProgress(250_000, 0, 200_000)).toEqual({ remaining: 0, progress: 1 })
    expect(freeDeliveryProgress(1_000, 0, 0)).toEqual({ remaining: 0, progress: 1 })
  })
})
