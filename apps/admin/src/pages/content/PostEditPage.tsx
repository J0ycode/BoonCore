import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { CheckboxField, ImageField, MarkdownField, TextField } from '../../components/cms/fields.tsx'
import { Banner as Notice, Button, Card, DeleteDialog, ErrorState, LoadingState, Page, PageLayout } from '@boon/ui'
import { cmsKeys, deletePost, fetchPost, isoToIstInput, istInputToIso, type Post, type PostInput, savePost, slugify } from '../../lib/cms.ts'

type Form = Omit<PostInput, 'tags' | 'publishedAt'> & { tags: string; publishedAt: string }

const empty: Form = {
  title: '',
  slug: '',
  coverImageUrl: null,
  excerpt: '',
  body: '',
  authorName: '',
  tags: '',
  isPublished: false,
  publishedAt: '',
  seoTitle: '',
  seoDescription: '',
}

const toForm = (p: Post): Form => ({ ...p, tags: p.tags.join(', '), publishedAt: isoToIstInput(p.publishedAt) })

const toInput = (f: Form): PostInput => ({
  ...f,
  slug: f.slug || slugify(f.title),
  tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean),
  publishedAt: istInputToIso(f.publishedAt),
})

export function PostEditPage() {
  const { id } = useParams()
  const postId = id ? Number(id) : undefined
  const post = useQuery({ queryKey: [...cmsKeys.posts, 'one', postId], queryFn: () => fetchPost(postId!), enabled: postId !== undefined })

  if (postId !== undefined && post.isPending) return <LoadingState label="Loading post…" />
  if (postId !== undefined && post.isError) {
    return (
      <Page title="Post" backTo="/content/blog" backLabel="Blog">
        <ErrorState message="Could not load this post." onRetry={() => post.refetch()} />
      </Page>
    )
  }
  return <PostForm key={postId ?? 'new'} id={postId} initial={post.data ? toForm(post.data) : empty} />
}

function PostForm({ id, initial }: { id?: number; initial: Form }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [form, setForm] = useState(initial)
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }))

  const save = useMutation({
    mutationFn: () => savePost(id, toInput(form)),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: cmsKeys.posts })
      navigate(`/content/blog/${p.id}`, { replace: true })
    },
  })
  const [removing, setRemoving] = useState(false)
  const remove = useMutation({
    mutationFn: () => deletePost(id!),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: cmsKeys.posts })
      navigate('/content/blog')
    },
  })
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate()
  }
  const error = (save.error ?? remove.error)?.message

  return (
    <Page title={id ? form.title || 'Post' : 'Add post'} backTo="/content/blog" backLabel="Blog">
      <form onSubmit={onSubmit}>
        {error && (
          <div className="mb-4">
            <Notice title="Could not save the post">{error}</Notice>
          </div>
        )}
        <PageLayout
          main={
            <>
              <Card>
                <div className="space-y-4">
                  <TextField label="Title" required maxLength={160} value={form.title} onChange={(v) => set('title', v)} />
                  <label className="block text-sm font-medium">
                    Excerpt
                    <span className="mt-0.5 block text-xs font-normal text-ink/60">Shown on the blog list; also used as the meta description if that is empty.</span>
                    <textarea
                      rows={2}
                      maxLength={300}
                      className="mt-1 w-full rounded-lg border border-line-strong bg-white px-3 py-2 text-sm font-normal"
                      value={form.excerpt}
                      onChange={(e) => set('excerpt', e.target.value)}
                    />
                  </label>
                  <MarkdownField label="Body" value={form.body} onChange={(v) => set('body', v)} rows={22} />
                </div>
              </Card>
              <Card title="Search engine listing">
                <div className="space-y-4">
                  <TextField
                    label="URL slug"
                    maxLength={80}
                    placeholder={slugify(form.title)}
                    hint={`/blog/${form.slug || slugify(form.title) || '…'}`}
                    value={form.slug}
                    onChange={(v) => set('slug', v)}
                  />
                  <TextField label="Page title" maxLength={70} placeholder={form.title} value={form.seoTitle} onChange={(v) => set('seoTitle', v)} />
                  <TextField label="Meta description" maxLength={170} value={form.seoDescription} onChange={(v) => set('seoDescription', v)} />
                </div>
              </Card>
            </>
          }
          aside={
            <>
              <Card title="Visibility">
                <div className="space-y-4">
                  <CheckboxField label="Published" checked={form.isPublished} onChange={(v) => set('isPublished', v)} />
                  <TextField
                    label="Publish date (IST)"
                    type="datetime-local"
                    hint="Leave empty to publish now. A future date schedules the post."
                    value={form.publishedAt}
                    onChange={(v) => set('publishedAt', v)}
                  />
                </div>
              </Card>
              <Card title="Details">
                <div className="space-y-4">
                  <ImageField label="Cover image" value={form.coverImageUrl} onChange={(url) => set('coverImageUrl', url)} />
                  <TextField label="Author" maxLength={80} value={form.authorName} onChange={(v) => set('authorName', v)} />
                  <TextField label="Tags" hint="Separate with commas, up to 10" value={form.tags} onChange={(v) => set('tags', v)} />
                </div>
              </Card>
              <div className="flex flex-wrap justify-between gap-2">
                {id && (
                  <>
                    <Button variant="critical" loading={remove.isPending} loadingLabel="Deleting…" onClick={() => setRemoving(true)}>
                      Delete
                    </Button>
                    <DeleteDialog
                      open={removing}
                      onClose={() => setRemoving(false)}
                      title="Delete this post"
                      credentials={false}
                      consequences={<p>The post is removed from the website for good.</p>}
                      actionLabel="Delete post"
                      onConfirm={async () => {
                        await remove.mutateAsync()
                      }}
                    />
                  </>
                )}
                <Button type="submit" variant="primary" loading={save.isPending}>
                  Save
                </Button>
              </div>
            </>
          }
        />
      </form>
    </Page>
  )
}
