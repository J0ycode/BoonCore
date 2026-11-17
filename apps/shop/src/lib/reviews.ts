import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { request } from './api.ts'

export type Review = { id: number; rating: number; title: string | null; body: string; createdAt: string; author: string; verifiedBuyer?: boolean }
export type ReviewPage = { avgRating: number | null; reviewCount: number; items: Review[]; total: number; page: number; pageCount: number }
export type ReviewInput = { rating: number; title?: string; body: string }

export const useReviews = (slug: string, page: number) =>
  useQuery({
    queryKey: ['reviews', slug, page],
    queryFn: () => request<ReviewPage>('GET', `/products/${encodeURIComponent(slug)}/reviews?page=${page}`),
    placeholderData: keepPreviousData,
  })

export const postReview = (slug: string, input: ReviewInput) =>
  request<{ review: Review }>('POST', `/products/${encodeURIComponent(slug)}/reviews`, input)

/** Fill (0, 0.5 or 1) for each of 5 stars, rounding the rating to the nearest half. */
export function starFills(rating: number): number[] {
  const halves = Math.round(Math.min(5, Math.max(0, rating)) * 2)
  return [0, 1, 2, 3, 4].map((i) => Math.min(1, Math.max(0, (halves - i * 2) / 2)))
}

/** Mirrors the API rules so most mistakes are caught before a round trip. */
export function validateReview(input: { rating: number; title: string; body: string }): string | null {
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) return 'Choose a rating from 1 to 5 stars.'
  if (input.title.trim().length > 120) return 'Keep the title under 120 characters.'
  const body = input.body.trim()
  if (body.length < 10) return 'Write at least 10 characters in your review.'
  if (body.length > 2000) return 'Keep your review under 2000 characters.'
  if (/[<>]/.test(input.title + body)) return 'Please remove the < and > characters.'
  return null
}
