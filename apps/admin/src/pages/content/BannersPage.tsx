import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { MoveButtons } from '../../components/cms/fields.tsx'
import { Thumb } from '../../components/Thumb.tsx'
import { Badge, Banner as Notice, ButtonLink, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { type Banner, cmsKeys, fetchBanners, moveId, reorderBanners } from '../../lib/cms.ts'
import { formatDateTime } from '../../lib/format.ts'

function status(b: Banner, now: number): { label: string; tone: 'success' | 'neutral' | 'info' | 'warning' } {
  if (!b.isActive) return { label: 'Hidden', tone: 'neutral' }
  if (b.startsAt && new Date(b.startsAt).getTime() > now) return { label: 'Scheduled', tone: 'info' }
  if (b.endsAt && new Date(b.endsAt).getTime() <= now) return { label: 'Ended', tone: 'warning' }
  return { label: 'Live', tone: 'success' }
}

export function BannersPage() {
  const qc = useQueryClient()
  const banners = useQuery({ queryKey: cmsKeys.banners, queryFn: fetchBanners })
  const reorder = useMutation({
    mutationFn: reorderBanners,
    onSuccess: (data) => qc.setQueryData(cmsKeys.banners, data),
  })
  const list = banners.data ?? []
  const now = Date.now()

  return (
    <Page
      title="Banners"
      subtitle="Hero slides at the top of the shop homepage, shown in this order."
      primaryAction={<ButtonLink to="/content/banners/new" variant="primary">Add banner</ButtonLink>}
    >
      {reorder.error && <Notice title="Could not reorder">{reorder.error.message}</Notice>}
      <Card flush>
        {banners.isPending ? (
          <LoadingState label="Loading banners…" />
        ) : banners.isError ? (
          <ErrorState onRetry={() => banners.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState heading="No banners yet" action={<ButtonLink to="/content/banners/new" variant="primary">Add banner</ButtonLink>}>
            Until you add one, the shop shows its built-in hero.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-ink/10">
            {list.map((b, i) => {
              const s = status(b, now)
              return (
                <li key={b.id} className="relative flex items-center gap-3 p-3 sm:gap-4">
                  <Thumb url={b.imageUrl} alt="" loading="lazy" className="h-12 w-16 shrink-0 rounded-md object-cover ring-1 ring-line sm:h-14 sm:w-24" />
                  <div className="min-w-0 flex-1">
                    <Link to={`/content/banners/${b.id}`} className="font-medium [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline">
                      {b.heading}
                    </Link>
                    <p className="truncate text-xs text-ink/60">
                      {b.startsAt || b.endsAt
                        ? `${b.startsAt ? formatDateTime(b.startsAt) : 'Now'} – ${b.endsAt ? formatDateTime(b.endsAt) : 'no end'}`
                        : 'Always on'}
                    </p>
                    <span className="sm:hidden"><Badge tone={s.tone}>{s.label}</Badge></span>
                  </div>
                  <span className="max-sm:hidden"><Badge tone={s.tone}>{s.label}</Badge></span>
                  <div className="relative z-[1]">
                  <MoveButtons
                    label={b.heading}
                    index={i}
                    count={list.length}
                    disabled={reorder.isPending}
                    onMove={(step) => reorder.mutate(moveId(list.map((x) => x.id), i, step))}
                  />
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
    </Page>
  )
}
