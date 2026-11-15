import { Link, useSearchParams } from 'react-router'
import { PageHeader } from '../components/PageHeader.tsx'
import { ResponsiveImage } from '../components/ResponsiveImage.tsx'
import { formatPostDate, useDocumentMeta, usePosts } from '../lib/cms.ts'
import { SIZES } from '../lib/images.ts'

export function BlogListPage() {
  const [params] = useSearchParams()
  const page = Math.max(1, Number(params.get('page')) || 1)
  const tag = params.get('tag') || undefined
  const { data, isPending, isError, refetch } = usePosts(page, tag)
  useDocumentMeta(tag ? `Blog: ${tag}` : 'Blog', 'Tips, guides and stories for new parents from the Boon Baby team.')

  const pageLink = (p: number) => {
    const next = new URLSearchParams(params)
    if (p > 1) next.set('page', String(p))
    else next.delete('page')
    const qs = next.toString()
    return qs ? `/blog?${qs}` : '/blog'
  }

  return (
    <>
      <PageHeader
        eyebrow="The Boon Baby journal"
        title={tag ? `Blog: ${tag}` : 'Blog'}
        subtitle={
          tag ? (
            <Link to="/blog" className="link">Show all posts</Link>
          ) : (
            'Tips, guides and stories for new parents from the Boon Baby team.'
          )
        }
      />
    <section aria-label="Posts" className="container-page py-10 sm:py-12">

      {isPending ? (
        <ul role="status" aria-label="Loading posts" className="grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="animate-pulse">
              <div className="aspect-[16/10] rounded-card bg-mist" />
              <div className="mt-4 h-5 w-3/4 rounded bg-mist" />
            </li>
          ))}
        </ul>
      ) : isError ? (
        <div role="alert" className="rounded-card bg-mist px-6 py-16 text-center">
          <p>We could not load the blog.</p>
          <button type="button" onClick={() => refetch()} className="btn-secondary mt-6">
            Try again
          </button>
        </div>
      ) : data.items.length === 0 ? (
        <p className="rounded-card bg-mist px-6 py-16 text-center text-muted">No posts yet. Check back soon.</p>
      ) : (
        <>
          <ul className="grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {data.items.map((p) => (
              <li key={p.slug}>
                <Link to={`/blog/${p.slug}`} className="group block rounded-card focus-visible:outline-offset-4">
                  <div className="aspect-[16/10] overflow-hidden rounded-card bg-mist">
                    {p.coverImageUrl && (
                      <ResponsiveImage
                        src={p.coverImageUrl}
                        alt=""
                        variants={p.coverImageInfo?.variants}
                        width={p.coverImageInfo?.width}
                        height={p.coverImageInfo?.height}
                        sizes={SIZES.blogCard}
                        className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none"
                      />
                    )}
                  </div>
                  <h2 className="mt-4 type-h3 leading-snug group-hover:underline">{p.title}</h2>
                </Link>
                <p className="mt-1 text-sm text-muted">
                  <time dateTime={p.publishedAt}>{formatPostDate(p.publishedAt)}</time>
                  {p.authorName && ` · ${p.authorName}`}
                </p>
                {p.excerpt && <p className="mt-2 line-clamp-3 text-muted">{p.excerpt}</p>}
              </li>
            ))}
          </ul>
          {data.pageCount > 1 && (
            <nav aria-label="Blog pages" className="mt-12 flex items-center justify-center gap-4 text-sm">
              {page > 1 && (
                <Link to={pageLink(page - 1)} className="btn-secondary">
                  Newer posts
                </Link>
              )}
              <span>
                Page {data.page} of {data.pageCount}
              </span>
              {page < data.pageCount && (
                <Link to={pageLink(page + 1)} className="btn-secondary">
                  Older posts
                </Link>
              )}
            </nav>
          )}
        </>
      )}
    </section>
    </>
  )
}
