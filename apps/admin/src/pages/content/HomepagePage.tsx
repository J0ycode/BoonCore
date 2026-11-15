import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { MoveButtons } from '../../components/cms/fields.tsx'
import { Badge, Banner as Notice, ButtonLink, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { cmsKeys, fetchSections, moveId, reorderSections, SECTION_TYPES, type Section } from '../../lib/cms.ts'

const typeLabel = (t: Section['type']) => SECTION_TYPES.find((x) => x.value === t)?.label ?? t

function summary(s: Section): string {
  switch (s.type) {
    case 'COLLECTION_PRODUCTS':
      return `${s.config.limit} products`
    case 'CATEGORY_TILES':
      return `${s.config.categoryIds.length} categories`
    case 'BANNER_STRIP':
      return s.config.text
    case 'RICH_TEXT':
      return s.config.body.slice(0, 80)
  }
}

export function HomepagePage() {
  const qc = useQueryClient()
  const sections = useQuery({ queryKey: cmsKeys.sections, queryFn: fetchSections })
  const reorder = useMutation({
    mutationFn: reorderSections,
    onSuccess: (data) => qc.setQueryData(cmsKeys.sections, data),
  })
  const list = sections.data ?? []

  return (
    <Page
      title="Homepage"
      subtitle="Blocks shown below the banners on the shop homepage, top to bottom."
      primaryAction={<ButtonLink to="/content/homepage/new" variant="primary">Add section</ButtonLink>}
    >
      {reorder.error && <Notice title="Could not reorder">{reorder.error.message}</Notice>}
      <Card flush>
        {sections.isPending ? (
          <LoadingState label="Loading sections…" />
        ) : sections.isError ? (
          <ErrorState onRetry={() => sections.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState heading="No sections yet" action={<ButtonLink to="/content/homepage/new" variant="primary">Add section</ButtonLink>}>
            Until you add one, the shop shows category tiles and a row for every collection.
          </EmptyState>
        ) : (
          <ol className="divide-y divide-ink/10">
            {list.map((s, i) => (
              <li key={s.id} className="flex items-center gap-4 p-3">
                <span className="w-6 text-center text-sm text-ink/50">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <Link to={`/content/homepage/${s.id}`} className="font-medium hover:underline">
                    {s.title || typeLabel(s.type)}
                  </Link>
                  <p className="truncate text-xs text-ink/60">
                    {typeLabel(s.type)} · {summary(s)}
                  </p>
                </div>
                <Badge tone={s.isActive ? 'success' : 'neutral'}>{s.isActive ? 'Visible' : 'Hidden'}</Badge>
                <MoveButtons
                  label={s.title || typeLabel(s.type)}
                  index={i}
                  count={list.length}
                  disabled={reorder.isPending}
                  onMove={(step) => reorder.mutate(moveId(list.map((x) => x.id), i, step))}
                />
              </li>
            ))}
          </ol>
        )}
      </Card>
    </Page>
  )
}
