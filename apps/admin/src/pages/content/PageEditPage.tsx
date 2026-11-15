import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { CheckboxField, MarkdownField, TextField } from '../../components/cms/fields.tsx'
import { Banner as Notice, Button, Card, DeleteDialog, ErrorState, LoadingState, Page, PageLayout } from '@boon/ui'
import { type CmsPageInput, cmsKeys, deleteCmsPage, fetchCmsPage, saveCmsPage, slugify } from '../../lib/cms.ts'

const empty: CmsPageInput = { title: '', slug: '', body: '', seoTitle: '', seoDescription: '', isPublished: false }

export function PageEditPage() {
  const { id } = useParams()
  const pageId = id ? Number(id) : undefined
  const page = useQuery({ queryKey: [...cmsKeys.pages, pageId], queryFn: () => fetchCmsPage(pageId!), enabled: pageId !== undefined })

  if (pageId !== undefined && page.isPending) return <LoadingState label="Loading page…" />
  if (pageId !== undefined && page.isError) {
    return (
      <Page title="Page" backTo="/content/pages" backLabel="Pages">
        <ErrorState message="Could not load this page." onRetry={() => page.refetch()} />
      </Page>
    )
  }
  return <PageForm key={pageId ?? 'new'} id={pageId} initial={page.data ?? empty} />
}

function PageForm({ id, initial }: { id?: number; initial: CmsPageInput }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [form, setForm] = useState(initial)
  const set = <K extends keyof CmsPageInput>(key: K, value: CmsPageInput[K]) => setForm((f) => ({ ...f, [key]: value }))

  const save = useMutation({
    mutationFn: () => saveCmsPage(id, { ...form, slug: form.slug || slugify(form.title) }),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: cmsKeys.pages })
      setForm((f) => ({ ...f, slug: p.slug }))
      navigate(`/content/pages/${p.id}`, { replace: true })
    },
  })
  const [removing, setRemoving] = useState(false)
  const remove = useMutation({
    mutationFn: () => deleteCmsPage(id!),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: cmsKeys.pages })
      navigate('/content/pages')
    },
  })
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate()
  }
  const error = (save.error ?? remove.error)?.message

  return (
    <Page title={id ? form.title || 'Page' : 'Add page'} backTo="/content/pages" backLabel="Pages">
      <form onSubmit={onSubmit}>
        {error && (
          <div className="mb-4">
            <Notice title="Could not save the page">{error}</Notice>
          </div>
        )}
        <PageLayout
          main={
            <Card>
              <div className="space-y-4">
                <TextField label="Title" required maxLength={120} value={form.title} onChange={(v) => set('title', v)} />
                <MarkdownField label="Content" value={form.body} onChange={(v) => set('body', v)} rows={20} />
              </div>
            </Card>
          }
          aside={
            <>
              <Card title="Visibility">
                <CheckboxField label="Published" checked={form.isPublished} onChange={(v) => set('isPublished', v)} />
              </Card>
              <Card title="Search engine listing">
                <div className="space-y-4">
                  <TextField
                    label="URL slug"
                    maxLength={80}
                    placeholder={slugify(form.title)}
                    hint={`/pages/${form.slug || slugify(form.title) || '…'}`}
                    value={form.slug}
                    onChange={(v) => set('slug', v)}
                  />
                  <TextField label="Page title" maxLength={70} placeholder={form.title} value={form.seoTitle} onChange={(v) => set('seoTitle', v)} />
                  <TextField label="Meta description" maxLength={170} value={form.seoDescription} onChange={(v) => set('seoDescription', v)} />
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
                      title="Delete this page"
                      credentials={false}
                      consequences={<p>The page is removed from the website for good.</p>}
                      actionLabel="Delete page"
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
