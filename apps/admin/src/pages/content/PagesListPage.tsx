import { useQuery } from '@tanstack/react-query'
import { Badge, ButtonLink, Card, EmptyState, Page, ResponsiveTable } from '@boon/ui'
import { cmsKeys, fetchCmsPages } from '../../lib/cms.ts'
import { formatDateTime } from '../../lib/format.ts'

export function PagesListPage() {
  const pages = useQuery({ queryKey: cmsKeys.pages, queryFn: fetchCmsPages })

  return (
    <Page
      title="Pages"
      subtitle="Published pages are linked in the shop footer at /pages/<slug>."
      primaryAction={<ButtonLink to="/content/pages/new" variant="primary">Add page</ButtonLink>}
    >
      <Card flush>
        {pages.data?.length === 0 ? (
          <EmptyState heading="No pages yet" action={<ButtonLink to="/content/pages/new" variant="primary">Add page</ButtonLink>} />
        ) : (
          <ResponsiveTable
            label="Pages"
            rows={pages.data}
            rowKey={(p) => p.id}
            loading={pages.isPending}
            error={pages.isError}
            onRetry={() => pages.refetch()}
            rowHref={(p) => `/content/pages/${p.id}`}
            columns={[
              { id: 'title', header: 'Title', cell: (p) => p.title },
              { id: 'slug', header: 'Address', cell: (p) => <span className="text-ink/60">/pages/{p.slug}</span> },
              { id: 'status', header: 'Status', cell: (p) => <Badge tone={p.isPublished ? 'success' : 'neutral'}>{p.isPublished ? 'Published' : 'Draft'}</Badge> },
              { id: 'updated', header: 'Updated', cell: (p) => <span className="text-ink/60">{formatDateTime(p.updatedAt)}</span> },
            ]}
            card={{
              primary: (p) => p.title,
              secondary: (p) => `/pages/${p.slug} · ${formatDateTime(p.updatedAt)}`,
              trailing: (p) => <Badge tone={p.isPublished ? 'success' : 'neutral'}>{p.isPublished ? 'Published' : 'Draft'}</Badge>,
            }}
          />
        )}
      </Card>
    </Page>
  )
}
