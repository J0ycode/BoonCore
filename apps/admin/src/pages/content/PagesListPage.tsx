import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Badge, ButtonLink, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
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
        {pages.isPending ? (
          <LoadingState label="Loading pages…" />
        ) : pages.isError ? (
          <ErrorState onRetry={() => pages.refetch()} />
        ) : pages.data.length === 0 ? (
          <EmptyState heading="No pages yet" action={<ButtonLink to="/content/pages/new" variant="primary">Add page</ButtonLink>} />
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-ink/60">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">Title</th>
                <th scope="col" className="px-4 py-2 font-medium">Address</th>
                <th scope="col" className="px-4 py-2 font-medium">Status</th>
                <th scope="col" className="px-4 py-2 font-medium">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink/10">
              {pages.data.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-2.5">
                    <Link to={`/content/pages/${p.id}`} className="font-medium hover:underline">
                      {p.title}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 text-ink/60">/pages/{p.slug}</td>
                  <td className="px-4 py-2.5">
                    <Badge tone={p.isPublished ? 'success' : 'neutral'}>{p.isPublished ? 'Published' : 'Draft'}</Badge>
                  </td>
                  <td className="px-4 py-2.5 text-ink/60">{formatDateTime(p.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </Page>
  )
}
