import { request } from './api.ts'

/** Website category tree (4 mains, one level of subcategories) and online products that still need one. */
export type WebSub = { id: number; name: string; slug: string; _count: { products: number } }
export type WebMain = { id: number; name: string; slug: string; children: WebSub[] }
export type UnplacedProduct = {
  id: number
  name: string
  slug: string
  sku: string | null
  image: { url: string; alt: string } | null
  category: { id: number; name: string }
}
/** count = all unplaced online products; matching = those that fit the search. */
export type Unplaced = { count: number; matching: number; page: number; pageSize: number; products: UnplacedProduct[] }

export const webTreeKey = ['admin', 'web-categories'] as const
export const webUnplacedKey = ['admin', 'web-categories', 'unplaced'] as const

export const fetchWebTree = async () => (await request<{ categories: WebMain[] }>('GET', '/web-categories')).categories
export const fetchUnplaced = (q: string, page: number) => {
  const params = new URLSearchParams({ page: String(page) })
  if (q) params.set('q', q)
  return request<Unplaced>('GET', `/web-categories/unplaced?${params}`)
}
export const assignWebCategory = (productIds: number[], websiteCategoryId: number) =>
  request<{ updated: number }>('POST', '/web-categories/assign', { productIds, websiteCategoryId })

export const createWebSub = (name: string, parentId: number) => request<unknown>('POST', '/web-categories', { name, parentId })
export const renameWebCategory = (id: number, name: string) => request<unknown>('PATCH', `/web-categories/${id}`, { name })
export const deleteWebSub = (id: number) => request<unknown>('DELETE', `/web-categories/${id}`)
export const reorderWebSubs = (parentId: number, ids: number[]) => request<unknown>('POST', '/web-categories/reorder', { parentId, ids })
