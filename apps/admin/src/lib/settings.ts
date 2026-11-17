import { request } from './api.ts'
import type { MessageTemplateKey } from './orders.ts'

export type ShopSettings = {
  shopName: string
  phone: string
  /** Read-only: checkout prices delivery from server config. */
  deliveryFee: number
  freeDeliveryThreshold: number
  /** Paise; 0 = free. Added to the order total at checkout when the customer picks gift wrap. */
  giftWrapFee: number
  /** Delivery estimate shown at checkout, in days from the order. */
  deliveryDaysMin: number
  deliveryDaysMax: number
}

export type MessageTemplate = {
  key: MessageTemplateKey
  body: string
  defaultBody: string
  updatedAt: string | null
  updatedBy: string | null
}

export const TEMPLATE_MAX_LENGTH = 1000

export const PLACEHOLDERS: { name: string; help: string }[] = [
  { name: 'name', help: 'Customer name on the order' },
  { name: 'orderNo', help: 'Order number, e.g. BB-2026-000123' },
  { name: 'items', help: 'One line per item with size and quantity' },
  { name: 'total', help: 'Order total in rupees' },
  { name: 'courier', help: 'Courier name (after shipping)' },
  { name: 'trackingNo', help: 'Tracking number (after shipping)' },
  { name: 'trackingUrl', help: 'Tracking link (after shipping)' },
  { name: 'shopName', help: 'Store name from these settings' },
]

export const settingsQueryKey = ['admin', 'settings'] as const
export const templatesQueryKey = ['admin', 'settings', 'templates'] as const

export const fetchSettings = async () => (await request<{ settings: ShopSettings }>('GET', '/settings')).settings

export const saveSettings = async (
  input: Pick<ShopSettings, 'shopName' | 'phone'> & Partial<Pick<ShopSettings, 'giftWrapFee' | 'deliveryDaysMin' | 'deliveryDaysMax'>>,
) =>
  (await request<{ settings: ShopSettings }>('PUT', '/settings', input)).settings

export const fetchTemplates = async () => (await request<{ templates: MessageTemplate[] }>('GET', '/settings/templates')).templates

export const saveTemplate = async (key: MessageTemplateKey, body: string) =>
  (await request<{ template: MessageTemplate }>('PUT', `/settings/templates/${key}`, { body })).template
