import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Badge, Button, ButtonLink, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { Thumb } from '../../components/Thumb.tsx'
import { cmsKeys, fetchPosts, type PostSummary } from '../../lib/cms.ts'
import { formatDateTime } from '../../lib/format.ts'

function status(p: PostSummary): { label: string; tone: 'success' | 'neutral' | 'info' } {
  if (!p.isPublished) return { label: 'Draft', tone: 'neutral' }
  if (p.publishedAt && new Date(p.publishedAt).getTime() > Date.now()) return { label: 'Scheduled', tone: 'info' }
  return { label: 'Published', tone: 'success' }
}

export function PostsListPage() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const page = Math.max(1, Number(params.get('page')) || 1)
  const posts = useQuery({ queryKey: [...cmsKeys.posts, { q, page }], queryFn: () => fetchPosts(page, q || undefined), placeholderData: keepPreviousData })
  const data = posts.data
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  const goTo = (changes: { q?: string; page?: number }) => {
    const next = new URLSearchParams()
    const nq = changes.q ?? q
    if (nq) next.set('q', nq)
    if (changes.page && changes.page > 1) next.set('page', String(changes.page))
    setParams(next)
  }
  const onSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    goTo({ q: String(new FormData(e.currentTarget).get('q') ?? '').trim(), page: 1 })
  }

  return (
    <Page title="Blog" primaryAction={<ButtonLink to="/content/blog/new" variant="primary">Add post</ButtonLink>}>
      <Card flush>
        <form role="search" onSubmit={onSearch} className="flex gap-2 border-b border-line p-4">
          <label htmlFor="post-search" className="sr-only">Search posts</label>
          <input id="post-search" name="q" type="search" defaultValue={q} placeholder="Search by title" className="min-w-0 flex-1 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-sm" />
          <Button type="submit">Search</Button>
        </form>
        {posts.isPending ? (
          <LoadingState label="Loading posts…" />
        ) : posts.isError ? (
          <ErrorState onRetry={() => posts.refetch()} />
        ) : posts.data.items.length === 0 ? (
          <EmptyState heading={q ? 'No posts match' : 'No posts yet'} action={!q && <ButtonLink to="/content/blog/new" variant="primary">Add post</ButtonLink>} />
        ) : (
          <ul className="divide-y divide-ink/10">
            {posts.data.items.map((p) => {
              const s = status(p)
              return (
                <li key={p.id} className="relative flex min-h-14 items-center gap-3 p-3 sm:gap-4">
                  <div className="h-12 w-16 shrink-0 sm:w-20 overflow-hidden rounded-md bg-mist ring-1 ring-line">
                    {p.coverImageUrl && <Thumb url={p.coverImageUrl} alt="" loading="lazy" className="size-full object-cover" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <Link to={`/content/blog/${p.id}`} className="font-medium [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline">
                      {p.title}
                    </Link>
                    <p className="truncate text-xs text-ink/60">
                      {p.publishedAt ? formatDateTime(p.publishedAt) : 'Not published'}
                      {p.tags.length > 0 && ` · ${p.tags.join(', ')}`}
                    </p>
                  </div>
                  <Badge tone={s.tone}>{s.label}</Badge>
                </li>
              )
            })}
          </ul>
        )}
        {data && lastPage > 1 && (
          <nav aria-label="Pages" className="flex items-center justify-end gap-2 border-t border-line p-3 text-sm">
            <Button disabled={page <= 1} onClick={() => goTo({ page: page - 1 })}>Previous</Button>
            <span>Page {page} of {lastPage}</span>
            <Button disabled={page >= lastPage} onClick={() => goTo({ page: page + 1 })}>Next</Button>
          </nav>
        )}
      </Card>
    </Page>
  )
}
