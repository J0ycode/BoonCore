import { starFills } from '../lib/reviews.ts'

const STAR = 'M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z'

/** Decorative stars; the accessible text is the label. */
export function Stars({ rating, className = 'size-4' }: { rating: number; className?: string }) {
  return (
    <span role="img" aria-label={`${rating} out of 5 stars`} className="inline-flex text-tangerine">
      {starFills(rating).map((fill, i) => (
        <svg key={i} viewBox="0 0 24 24" aria-hidden className={className}>
          <path d={STAR} fill="none" stroke="currentColor" strokeWidth="1.5" />
          {fill > 0 && (
            <path d={STAR} fill="currentColor" style={fill < 1 ? { clipPath: 'inset(0 50% 0 0)' } : undefined} />
          )}
        </svg>
      ))}
    </span>
  )
}

export function RatingSummary({ avgRating, reviewCount }: { avgRating: number | null; reviewCount: number }) {
  if (avgRating === null || reviewCount === 0) return null
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <Stars rating={avgRating} />
      <span className="text-muted">
        {avgRating.toFixed(1)} ({reviewCount} {reviewCount === 1 ? 'review' : 'reviews'})
      </span>
    </span>
  )
}
