import { request } from './api.ts'

/** Website category tree (4 mains, one level of subcategories) and the store category mapping. */
export type WebSub = { id: number; name: string; slug: string; _count: { products: number } }
export type WebMain = { id: number; name: string; slug: string; children: WebSub[] }
export type StoreCategoryLink = { id: number; name: string; webCategoryId: number | null; parent: { name: string } | null }
export type Unplaced = { count: number; products: { id: number; name: string; slug: string; category: { id: number; name: string } }[] }

export const webTreeKey = ['admin', 'web-categories'] as const
export const webMappingKey = ['admin', 'web-categories', 'mapping'] as const
export const webUnplacedKey = ['admin', 'web-categories', 'unplaced'] as const

export const fetchWebTree = async () => (await request<{ categories: WebMain[] }>('GET', '/web-categories')).categories
export const fetchWebMapping = async () => (await request<{ storeCategories: StoreCategoryLink[] }>('GET', '/web-categories/mapping')).storeCategories
export const fetchUnplaced = () => request<Unplaced>('GET', '/web-categories/unplaced')

export const createWebSub = (name: string, parentId: number) => request<unknown>('POST', '/web-categories', { name, parentId })
export const renameWebCategory = (id: number, name: string) => request<unknown>('PATCH', `/web-categories/${id}`, { name })
export const deleteWebSub = (id: number) => request<unknown>('DELETE', `/web-categories/${id}`)
export const reorderWebSubs = (parentId: number, ids: number[]) => request<unknown>('POST', '/web-categories/reorder', { parentId, ids })
export const mapStoreCategory = (id: number, webCategoryId: number | null) =>
  request<unknown>('PUT', `/web-categories/mapping/${id}`, { webCategoryId })
