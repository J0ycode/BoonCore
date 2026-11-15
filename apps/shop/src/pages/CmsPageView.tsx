import { useParams } from 'react-router'
import { PageHeader } from '../components/PageHeader.tsx'
import { ApiError } from '../lib/api.ts'
import { useCmsPage, useDocumentMeta } from '../lib/cms.ts'
import { Markdown } from '../lib/markdown.tsx'
import { NotFoundPage } from './NotFoundPage.tsx'

export function CmsPageView() {
  const { slug = '' } = useParams()
  const { data: page, isPending, isError, error, refetch } = useCmsPage(slug)
  useDocumentMeta(page ? page.seoTitle || page.title : undefined, page?.seoDescription)

  if (isPending) {
    return (
      <div role="status" aria-label="Loading" className="container-page animate-pulse space-y-4 py-12">
        <div className="h-9 w-2/3 rounded-lg bg-mist" />
        <div className="h-4 rounded bg-mist" />
        <div className="h-4 w-5/6 rounded bg-mist" />
      </div>
    )
  }
  if (isError) {
    if (error instanceof ApiError && error.status === 404) return <NotFoundPage />
    return (
      <div role="alert" className="container-page py-16 text-center">
        <p>We could not load this page.</p>
        <button type="button" onClick={() => refetch()} className="btn-secondary mt-6">
          Try again
        </button>
      </div>
    )
  }
  return (
    <article>
      <PageHeader title={page.title} narrow />
      <div className="container-page py-10 sm:py-12">
        <Markdown source={page.body} className="mx-auto max-w-3xl" />
      </div>
    </article>
  )
}
