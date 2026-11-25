import type { BadgeTone } from '@boon/ui'
import { request } from './api.ts'

export type CampaignStatus = 'PLANNING' | 'ACTIVE' | 'DONE'
export type ItemType = 'PLAN' | 'VIDEO_SCRIPT' | 'POST' | 'WHATSAPP' | 'GOOGLE_POST' | 'IDEA'
export type Channel = 'INSTAGRAM' | 'FACEBOOK' | 'WHATSAPP' | 'GOOGLE' | 'WEBSITE' | 'IN_STORE' | 'ALL'
export type ItemStatus = 'DRAFT' | 'READY' | 'POSTED'

/** Dates are IST calendar days, "YYYY-MM-DD". */
export type CampaignInput = { name: string; startDate: string; endDate: string; goal: string | null; notes: string | null; status: CampaignStatus }
export type Campaign = CampaignInput & { id: number; createdAt: string; updatedAt: string }
export type CampaignSummary = Campaign & { itemCounts: Record<ItemStatus, number> }

export type Asset = { id: number; url: string; fileName: string; width: number; height: number; createdAt: string }

export type ItemInput = {
  campaignId: number | null
  type: ItemType
  title: string
  channels: Channel[]
  scheduledFor: string | null
  body: string
  bodyMl: string | null
  hashtags: string | null
  status: ItemStatus
  assetIds: number[]
}
export type Item = Omit<ItemInput, 'assetIds'> & {
  id: number
  campaignName: string | null
  postedAt: string | null
  assets: Asset[]
  createdAt: string
  updatedAt: string
}
export type ItemFilters = { campaignId?: number | 'none'; type?: ItemType; channel?: Channel; status?: ItemStatus; from?: string; to?: string }

export const marketingKeys = {
  all: ['admin', 'marketing'] as const,
  campaigns: ['admin', 'marketing', 'campaigns'] as const,
  campaign: (id: number) => ['admin', 'marketing', 'campaigns', id] as const,
  items: ['admin', 'marketing', 'items'] as const,
  item: (id: number) => ['admin', 'marketing', 'items', id] as const,
  assets: ['admin', 'marketing', 'assets'] as const,
}

export const fetchCampaigns = async () => (await request<{ campaigns: CampaignSummary[] }>('GET', '/marketing/campaigns')).campaigns
export const fetchCampaign = async (id: number) => (await request<{ campaign: Campaign; items: Item[] }>('GET', `/marketing/campaigns/${id}`)).campaign
export const saveCampaign = async (id: number | undefined, input: CampaignInput) =>
  (await request<{ campaign: Campaign }>(id ? 'PUT' : 'POST', id ? `/marketing/campaigns/${id}` : '/marketing/campaigns', input)).campaign
export const deleteCampaign = (id: number) => request<void>('DELETE', `/marketing/campaigns/${id}`)

export function fetchItems(filters: ItemFilters) {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(filters)) if (v !== undefined && v !== '') qs.set(k, String(v))
  return request<{ items: Item[] }>('GET', `/marketing/items?${qs}`).then((r) => r.items)
}
export const fetchItem = async (id: number) => (await request<{ item: Item }>('GET', `/marketing/items/${id}`)).item
export const saveItem = async (id: number | undefined, input: ItemInput) =>
  (await request<{ item: Item }>(id ? 'PUT' : 'POST', id ? `/marketing/items/${id}` : '/marketing/items', input)).item
export const markItemPosted = async (id: number) => (await request<{ item: Item }>('POST', `/marketing/items/${id}/posted`)).item
export const deleteItem = (id: number) => request<void>('DELETE', `/marketing/items/${id}`)

export const fetchAssets = async () => (await request<{ assets: Asset[] }>('GET', '/marketing/assets')).assets
export async function uploadAsset(file: File): Promise<Asset> {
  const form = new FormData()
  form.append('image', file)
  return (await request<{ asset: Asset }>('POST', '/marketing/assets', form)).asset
}
/** Same-origin link that downloads the stored image as an attachment. */
export const assetDownloadHref = (id: number) => `/api/admin/marketing/assets/${id}/download`

export const campaignStatusLabels: Record<CampaignStatus, string> = { PLANNING: 'Planning', ACTIVE: 'Active', DONE: 'Done' }
export const campaignStatusTones: Record<CampaignStatus, BadgeTone> = { PLANNING: 'info', ACTIVE: 'success', DONE: 'neutral' }
export const itemStatusLabels: Record<ItemStatus, string> = { DRAFT: 'Draft', READY: 'Ready', POSTED: 'Posted' }
export const itemStatusTones: Record<ItemStatus, BadgeTone> = { DRAFT: 'warning', READY: 'info', POSTED: 'success' }
export const typeLabels: Record<ItemType, string> = {
  PLAN: 'Plan',
  VIDEO_SCRIPT: 'Video script',
  POST: 'Post',
  WHATSAPP: 'WhatsApp',
  GOOGLE_POST: 'Google post',
  IDEA: 'Idea',
}
export const channelLabels: Record<Channel, string> = {
  INSTAGRAM: 'Instagram',
  FACEBOOK: 'Facebook',
  WHATSAPP: 'WhatsApp',
  GOOGLE: 'Google',
  WEBSITE: 'Website',
  IN_STORE: 'In store',
  ALL: 'All channels',
}
export const itemTypes = Object.keys(typeLabels) as ItemType[]
export const channels = Object.keys(channelLabels) as Channel[]
export const itemStatuses = Object.keys(itemStatusLabels) as ItemStatus[]
export const campaignStatuses = Object.keys(campaignStatusLabels) as CampaignStatus[]

const dayFormat = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const shortDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
/** "Thu, 26 Nov" for a stored calendar day. */
export const formatDay = (ymd: string) => dayFormat.format(new Date(`${ymd}T00:00:00Z`))
export const formatDateRange = (from: string, to: string) => `${shortDay.format(new Date(`${from}T00:00:00Z`))} – ${shortDay.format(new Date(`${to}T00:00:00Z`))}`
/** Today's calendar day in India. */
export const istToday = (now = new Date()) => new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10)

/**
 * Text staff paste into Instagram, Facebook or WhatsApp: the caption with markdown markers removed, then the
 * hashtags on their own paragraph.
 */
export function captionText(body: string, hashtags: string | null) {
  const plain = body
    .split('\n')
    .map((line) => line.replace(/^#{1,6}\s+/, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1'))
    .join('\n')
    .trim()
  const tags = hashtags?.trim()
  return tags ? (plain ? `${plain}\n\n${tags}` : tags) : plain
}

/** Agenda groups in date order; undated items last under `null`. */
export function groupByDay<T extends { scheduledFor: string | null }>(items: T[]): { day: string | null; items: T[] }[] {
  const groups = new Map<string | null, T[]>()
  for (const item of items) groups.set(item.scheduledFor, [...(groups.get(item.scheduledFor) ?? []), item])
  return [...groups.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)))
    .map(([day, list]) => ({ day, items: list }))
}
