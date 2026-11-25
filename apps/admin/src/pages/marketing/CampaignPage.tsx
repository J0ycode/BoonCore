import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { Badge, ButtonLink, Card, ErrorState, LoadingState, Page } from '@boon/ui'
import { Markdown } from '../../lib/markdown.tsx'
import { campaignStatusLabels, campaignStatusTones, fetchCampaign, formatDateRange, marketingKeys } from '../../lib/marketing.ts'
import { Agenda } from './Agenda.tsx'

/** One campaign: its goal and notes, then every item as a day-by-day agenda. */
export function CampaignPage() {
  const id = Number(useParams().id)
  const detail = useQuery({ queryKey: marketingKeys.campaign(id), queryFn: () => fetchCampaign(id) })
  const c = detail.data

  if (detail.isPending) return <LoadingState label="Loading campaign…" />
  if (!c) {
    return (
      <Page title="Campaign" backTo="/marketing" backLabel="Marketing">
        <ErrorState message="Could not load this campaign." onRetry={() => detail.refetch()} />
      </Page>
    )
  }
  return (
    <Page
      title={c.name}
      subtitle={formatDateRange(c.startDate, c.endDate)}
      titleMeta={<Badge tone={campaignStatusTones[c.status]}>{campaignStatusLabels[c.status]}</Badge>}
      backTo="/marketing"
      backLabel="Marketing"
      secondaryActions={<ButtonLink to={`/marketing/campaigns/${c.id}/edit`}>Edit campaign</ButtonLink>}
    >
      {(c.goal || c.notes) && (
        <Card className="mb-4">
          {c.goal && (
            <p className="text-sm">
              <span className="font-medium">Goal:</span> {c.goal}
            </p>
          )}
          {c.notes && (
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer font-medium">Notes</summary>
              <Markdown source={c.notes} className="mt-2" />
            </details>
          )}
        </Card>
      )}
      <Agenda campaignId={c.id} newItemHref={`/marketing/items/new?campaignId=${c.id}`} />
    </Page>
  )
}
