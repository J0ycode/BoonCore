import { Link, useParams } from 'react-router'
import { ResponsiveImage } from '../components/ResponsiveImage.tsx'
import { ApiError } from '../lib/api.ts'
import { formatPostDate, useDocumentMeta, usePost } from '../lib/cms.ts'
import { SIZES } from '../lib/images.ts'
import { Markdown } from '../lib/markdown.tsx'
import { NotFoundPage } from './NotFoundPage.tsx'

export function BlogPostPage() {
  const { slug = '' } = useParams()
  const { data: post, isPending, isError, error, refetch } = usePost(slug)
  useDocumentMeta(post ? post.seoTitle || post.title : undefined, post ? post.seoDescription || post.excerpt : undefined)

  if (isPending) {
    return (
      <div role="status" aria-label="Loading" className="mx-auto max-w-3xl animate-pulse space-y-4 px-4 py-12">
        <div className="h-9 w-2/3 rounded-lg bg-mist" />
        <div className="aspect-[16/9] rounded-card bg-mist" />
      </div>
    )
  }
  if (isError) {
    if (error instanceof ApiError && error.status === 404) return <NotFoundPage />
    return (
      <div role="alert" className="container-page py-16 text-center">
        <p>We could not load this post.</p>
        <button type="button" onClick={() => refetch()} className="btn-secondary mt-6">
          Try again
        </button>
      </div>
    )
  }
  return (
    <article className="container-page py-10 sm:py-14">
      <div className="mx-auto max-w-3xl">
      <Link to="/blog" className="link inline-flex min-h-11 items-center text-sm">
        All posts
      </Link>
      <h1 className="type-h1 mt-2">{post.title}</h1>
      <p className="mt-3 text-sm text-muted">
        <time dateTime={post.publishedAt}>{formatPostDate(post.publishedAt)}</time>
        {post.authorName && ` · ${post.authorName}`}
      </p>
      {post.coverImageUrl && (
        <ResponsiveImage
          src={post.coverImageUrl}
          alt=""
          variants={post.coverImageInfo?.variants}
          width={post.coverImageInfo?.width}
          height={post.coverImageInfo?.height}
          sizes={SIZES.blogCover}
          priority
          className="mt-8 aspect-[16/9] w-full rounded-card object-cover"
        />
      )}
      <Markdown source={post.body} className="mt-8" />
      {post.tags.length > 0 && (
        <ul aria-label="Tags" className="mt-10 flex flex-wrap gap-2">
          {post.tags.map((t) => (
            <li key={t}>
              <Link to={`/blog?tag=${encodeURIComponent(t)}`} className="chip bg-mist">
                {t}
              </Link>
            </li>
          ))}
        </ul>
      )}
      </div>
    </article>
  )
}
