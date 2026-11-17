import { useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { ApiError, errorMessage } from '../lib/api.ts'
import { formatDate } from '../lib/orders.ts'
import { postReview, useReviews, validateReview } from '../lib/reviews.ts'
import { useMe } from '../lib/shop.ts'
import { LoginForm } from './LoginForm.tsx'
import { RatingSummary, Stars } from './Stars.tsx'

const field = 'field mt-1'
function ReviewForm({ slug, onPosted, onCancel }: { slug: string; onPosted: () => void; onCancel: () => void }) {
  const id = useId()
  const qc = useQueryClient()
  const [rating, setRating] = useState(0)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const invalid = validateReview({ rating, title, body })
    setError(invalid)
    if (invalid) return
    setBusy(true)
    try {
      await postReview(slug, { rating, title: title.trim() || undefined, body: body.trim() })
      await qc.invalidateQueries({ queryKey: ['reviews', slug] })
      await qc.invalidateQueries({ queryKey: ['product', slug] })
      onPosted()
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 403
          ? 'Only customers who bought this product can review it.'
          : err instanceof ApiError && err.status === 409
            ? 'You have already reviewed this product.'
            : errorMessage(err, 'Could not post your review. Please try again.'),
      )
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate aria-label="Write a review" className="mt-4 grid gap-4 rounded-card border border-line p-5">
      <fieldset>
        <legend className="text-sm font-medium">Your rating</legend>
        <div className="mt-1 flex">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="cursor-pointer rounded p-0.5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-sky-700">
              <input type="radio" name={`${id}-rating`} value={n} checked={rating === n} onChange={() => setRating(n)} className="sr-only" />
              <span className="sr-only">{n} {n === 1 ? 'star' : 'stars'}</span>
              <svg viewBox="0 0 24 24" aria-hidden className={`size-8 ${n <= rating ? 'text-tangerine' : 'text-ink/25'}`}>
                <path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z" fill="currentColor" />
              </svg>
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor={`${id}-title`} className="text-sm font-medium">Title (optional)</label>
        <input id={`${id}-title`} className={`${field} h-11`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
      </div>
      <div>
        <label htmlFor={`${id}-body`} className="text-sm font-medium">Your review</label>
        <textarea
          id={`${id}-body`}
          className={`${field} min-h-28 py-3`}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={2000}
          required
        />
      </div>
      <p role="alert" className="text-sm text-berry-700">{error}</p>
      <div className="flex gap-3">
        <button type="submit" disabled={busy} className="btn-primary">
          {busy ? 'Posting…' : 'Post review'}
        </button>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </form>
  )
}

export function Reviews({ slug }: { slug: string }) {
  const me = useMe()
  const [page, setPage] = useState(1)
  const [writing, setWriting] = useState(false)
  const [posted, setPosted] = useState(false)
  const reviews = useReviews(slug, page)

  return (
    <section className="mt-16" aria-labelledby="reviews-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="reviews-title" className="type-h2">Reviews</h2>
          {reviews.data && <RatingSummary avgRating={reviews.data.avgRating} reviewCount={reviews.data.reviewCount} />}
        </div>
        {!writing && !posted && me.data && (
          <button type="button" onClick={() => setWriting(true)} className="btn-primary">Write a review</button>
        )}
      </div>
      <p aria-live="polite" className="mt-2 text-sm text-leaf-700">{posted ? 'Thanks! Your review has been posted.' : ''}</p>
      {writing && (
        <ReviewForm
          slug={slug}
          onCancel={() => setWriting(false)}
          onPosted={() => {
            setWriting(false)
            setPosted(true)
          }}
        />
      )}
      {!me.isPending && !me.data && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer font-medium underline">Log in to write a review</summary>
          <div className="mt-4">
            <LoginForm />
          </div>
        </details>
      )}
      {reviews.isPending ? (
        <p aria-busy className="mt-4 text-muted">Loading reviews…</p>
      ) : reviews.isError ? (
        <p className="mt-4 text-muted">Could not load reviews. Please try again.</p>
      ) : reviews.data.items.length === 0 ? (
        <p className="mt-4 text-muted">No reviews yet.</p>
      ) : (
        <>
          <ul className="mt-6 divide-y divide-line" aria-busy={reviews.isPlaceholderData}>
            {reviews.data.items.map((r) => (
              <li key={r.id} className="py-5">
                <Stars rating={r.rating} />
                {r.title && <h3 className="mt-1 font-semibold">{r.title}</h3>}
                <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-ink/80">{r.body}</p>
                <p className="mt-2 text-xs text-muted">
                  {r.author} · <time dateTime={r.createdAt}>{formatDate(r.createdAt)}</time>
                  {r.verifiedBuyer && (
                    <span className="ml-2 inline-flex items-center rounded-pill bg-leaf-50 px-2 py-0.5 font-semibold text-leaf-700">Verified buyer</span>
                  )}
                </p>
              </li>
            ))}
          </ul>
          {reviews.data.pageCount > 1 && (
            <nav aria-label="Review pages" className="mt-4 flex items-center gap-4 text-sm">
              <button type="button" className="btn-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </button>
              <span aria-live="polite">Page {reviews.data.page} of {reviews.data.pageCount}</span>
              <button
                type="button"
                className="btn-secondary"
                disabled={page >= reviews.data.pageCount}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  )
}
