import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { ApiError, get } from './api.ts'
import type { ImageInfo } from './images.ts'

export type CmsBanner = {
  id: number
  heading: string
  subtext: string
  buttonLabel: string
  buttonLink: string
  imageUrl: string
  mobileImageUrl: string | null
  imageInfo?: ImageInfo
  mobileImageInfo?: ImageInfo
}

type SectionBase = { id: number; title: string }
export type CmsSection =
  | (SectionBase & { type: 'COLLECTION_PRODUCTS'; collection: { name: string; slug: string }; limit: number })
  | (SectionBase & { type: 'CATEGORY_TILES'; categories: { id: number; name: string; slug: string }[] })
  | (SectionBase & { type: 'BANNER_STRIP'; text: string; linkLabel: string; link: string; imageUrl: string | null; imageInfo?: ImageInfo })
  | (SectionBase & { type: 'RICH_TEXT'; body: string })

export type CmsHome = { banners: CmsBanner[]; sections: CmsSection[] }

export type CmsPage = { slug: string; title: string; body: string; seoTitle: string; seoDescription: string; updatedAt: string }

export type PostSummary = {
  slug: string
  title: string
  coverImageUrl: string | null
  coverImageInfo?: ImageInfo
  excerpt: string
  authorName: string
  tags: string[]
  publishedAt: string
}
export type Post = PostSummary & { body: string; seoTitle: string; seoDescription: string }
export type PostList = { items: PostSummary[]; total: number; page: number; pageCount: number }

const noRetryOn404 = (count: number, err: unknown) => !(err instanceof ApiError && err.status === 404) && count < 1

export const useCmsHome = () =>
  useQuery({ queryKey: ['cms', 'home'], queryFn: () => get<CmsHome>('/cms/home'), staleTime: 60_000 })

export const useCmsPages = () =>
  useQuery({
    queryKey: ['cms', 'pages'],
    queryFn: async () => (await get<{ pages: { slug: string; title: string }[] }>('/cms/pages')).pages,
    staleTime: 10 * 60_000,
  })

export const useCmsPage = (slug: string) =>
  useQuery({
    queryKey: ['cms', 'page', slug],
    queryFn: async () => (await get<{ page: CmsPage }>(`/cms/pages/${encodeURIComponent(slug)}`)).page,
    retry: noRetryOn404,
  })

export const usePosts = (page: number, tag?: string) => {
  const qs = new URLSearchParams({ page: String(page), ...(tag ? { tag } : {}) }).toString()
  return useQuery({
    queryKey: ['cms', 'posts', qs],
    queryFn: () => get<PostList>(`/cms/posts?${qs}`),
    placeholderData: (prev) => prev,
  })
}

export const usePost = (slug: string) =>
  useQuery({
    queryKey: ['cms', 'post', slug],
    queryFn: async () => (await get<{ post: Post }>(`/cms/posts/${encodeURIComponent(slug)}`)).post,
    retry: noRetryOn404,
  })

const SITE = 'Boon Baby'

/** Sets document.title and the meta description for the current page; restores the previous values on leave. */
export function useDocumentMeta(title: string | undefined, description?: string) {
  useEffect(() => {
    if (!title) return
    const prevTitle = document.title
    document.title = title === SITE ? SITE : `${title} | ${SITE}`
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]')
    const created = !meta
    if (!meta) {
      meta = document.createElement('meta')
      meta.name = 'description'
      document.head.append(meta)
    }
    const prevDescription = meta.content
    if (description) meta.content = description
    return () => {
      document.title = prevTitle
      if (created) meta.remove()
      else meta.content = prevDescription
    }
  }, [title, description])
}

const dateFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })
export const formatPostDate = (iso: string) => dateFormat.format(new Date(iso))
