import { request } from './api.ts'

export type Banner = {
  id: number
  heading: string
  subtext: string
  buttonLabel: string
  buttonLink: string
  imageUrl: string
  mobileImageUrl: string | null
  sortOrder: number
  isActive: boolean
  startsAt: string | null
  endsAt: string | null
  updatedAt: string
}
export type BannerInput = Omit<Banner, 'id' | 'sortOrder' | 'updatedAt'>

export type SectionType = 'COLLECTION_PRODUCTS' | 'CATEGORY_TILES' | 'BANNER_STRIP' | 'RICH_TEXT'
export type SectionConfig = {
  COLLECTION_PRODUCTS: { collectionId: number; limit: number }
  CATEGORY_TILES: { categoryIds: number[] }
  BANNER_STRIP: { text: string; linkLabel: string; link: string; imageUrl: string | null }
  RICH_TEXT: { body: string }
}
export type SectionInput = {
  [T in SectionType]: { type: T; title: string; isActive: boolean; config: SectionConfig[T] }
}[SectionType]
export type Section = SectionInput & { id: number; sortOrder: number; updatedAt: string }

export const SECTION_TYPES: { value: SectionType; label: string; hint: string }[] = [
  { value: 'COLLECTION_PRODUCTS', label: 'Collection products', hint: 'A row of products from one collection' },
  { value: 'CATEGORY_TILES', label: 'Category tiles', hint: 'Tiles linking to the categories you pick' },
  { value: 'BANNER_STRIP', label: 'Banner strip', hint: 'A one-line announcement with an optional button' },
  { value: 'RICH_TEXT', label: 'Rich text', hint: 'Free text written in markdown' },
]

export type CmsPageSummary = { id: number; slug: string; title: string; isPublished: boolean; updatedAt: string }
export type CmsPage = CmsPageSummary & { body: string; seoTitle: string; seoDescription: string }
export type CmsPageInput = Omit<CmsPage, 'id' | 'updatedAt'>

export type PostSummary = {
  id: number
  slug: string
  title: string
  coverImageUrl: string | null
  excerpt: string
  authorName: string
  tags: string[]
  isPublished: boolean
  publishedAt: string | null
  updatedAt: string
}
export type Post = PostSummary & { body: string; seoTitle: string; seoDescription: string }
export type PostInput = Omit<Post, 'id' | 'updatedAt'>
export type PostPage = { items: PostSummary[]; total: number; page: number; pageSize: number }

export const cmsKeys = {
  banners: ['admin', 'cms', 'banners'] as const,
  sections: ['admin', 'cms', 'sections'] as const,
  pages: ['admin', 'cms', 'pages'] as const,
  posts: ['admin', 'cms', 'posts'] as const,
}

export async function uploadCmsImage(file: File): Promise<string> {
  const form = new FormData()
  form.append('image', file)
  return (await request<{ url: string }>('POST', '/cms/images', form)).url
}

export const fetchBanners = async () => (await request<{ banners: Banner[] }>('GET', '/cms/banners')).banners
export const fetchBanner = async (id: number) => (await request<{ banner: Banner }>('GET', `/cms/banners/${id}`)).banner
export const saveBanner = async (id: number | undefined, input: BannerInput) =>
  (await request<{ banner: Banner }>(id ? 'PUT' : 'POST', id ? `/cms/banners/${id}` : '/cms/banners', input)).banner
export const deleteBanner = (id: number) => request<void>('DELETE', `/cms/banners/${id}`)
export const reorderBanners = async (ids: number[]) => (await request<{ banners: Banner[] }>('PATCH', '/cms/banners/order', { ids })).banners

export const fetchSections = async () => (await request<{ sections: Section[] }>('GET', '/cms/sections')).sections
export const fetchSection = async (id: number) => (await request<{ section: Section }>('GET', `/cms/sections/${id}`)).section
export const saveSection = async (id: number | undefined, input: SectionInput) =>
  (await request<{ section: Section }>(id ? 'PUT' : 'POST', id ? `/cms/sections/${id}` : '/cms/sections', input)).section
export const deleteSection = (id: number) => request<void>('DELETE', `/cms/sections/${id}`)
export const reorderSections = async (ids: number[]) =>
  (await request<{ sections: Section[] }>('PATCH', '/cms/sections/order', { ids })).sections

export const fetchCmsPages = async () => (await request<{ pages: CmsPageSummary[] }>('GET', '/cms/pages')).pages
export const fetchCmsPage = async (id: number) => (await request<{ page: CmsPage }>('GET', `/cms/pages/${id}`)).page
export const saveCmsPage = async (id: number | undefined, input: CmsPageInput) =>
  (await request<{ page: CmsPage }>(id ? 'PUT' : 'POST', id ? `/cms/pages/${id}` : '/cms/pages', input)).page
export const deleteCmsPage = (id: number) => request<void>('DELETE', `/cms/pages/${id}`)

export const fetchPosts = (page: number, q?: string) =>
  request<PostPage>('GET', `/cms/posts?${new URLSearchParams({ page: String(page), pageSize: '25', ...(q ? { q } : {}) })}`)
export const fetchPost = async (id: number) => (await request<{ post: Post }>('GET', `/cms/posts/${id}`)).post
export const savePost = async (id: number | undefined, input: PostInput) =>
  (await request<{ post: Post }>(id ? 'PUT' : 'POST', id ? `/cms/posts/${id}` : '/cms/posts', input)).post
export const deletePost = (id: number) => request<void>('DELETE', `/cms/posts/${id}`)

const IST_OFFSET_MS = 330 * 60_000

/** ISO instant to the "YYYY-MM-DDTHH:mm" value of a datetime-local input, in IST. */
export function isoToIstInput(iso: string | null): string {
  if (!iso) return ''
  return new Date(new Date(iso).getTime() + IST_OFFSET_MS).toISOString().slice(0, 16)
}

/** datetime-local value read as IST to an ISO instant with offset; empty means no date. */
export const istInputToIso = (value: string): string | null => (value ? `${value}:00+05:30` : null)

/** Moves the item at `from` one step up (-1) or down (+1); returns the new id order. */
export function moveId(ids: number[], from: number, step: -1 | 1): number[] {
  const to = from + step
  if (to < 0 || to >= ids.length) return ids
  const next = [...ids]
  ;[next[from], next[to]] = [next[to], next[from]]
  return next
}

export const slugify = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '')
