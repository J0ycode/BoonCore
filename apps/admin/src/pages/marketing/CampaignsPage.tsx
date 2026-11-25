import { useQuery } from '@tanstack/react-query'
import { Badge, ButtonLink, Card, EmptyState, ErrorState, Page, ResponsiveTable } from '@boon/ui'
import {
  campaignStatusLabels,
  campaignStatusTones,
  fetchCampaigns,
  formatDateRange,
  marketingKeys,
  type CampaignSummary,
} from '../../lib/marketing.ts'

const addButton = <ButtonLink to="/marketing/campaigns/new" variant="primary">New campaign</ButtonLink>
const counts = (c: CampaignSummary) => `${c.itemCounts.DRAFT} draft · ${c.itemCounts.READY} ready · ${c.itemCounts.POSTED} posted`
const status = (c: CampaignSummary) => <Badge tone={campaignStatusTones[c.status]}>{campaignStatusLabels[c.status]}</Badge>

/** Every marketing campaign, newest first. Each opens its plan, scripts, captions and calendar. */
export function CampaignsPage() {
  const list = useQuery({ queryKey: marketingKeys.campaigns, queryFn: fetchCampaigns })
  const campaigns = list.data

  return (
    <Page
      title="Marketing"
      subtitle="Campaign plans, video scripts, captions and images, ready to post from a phone."
      primaryAction={addButton}
      secondaryActions={<ButtonLink to="/marketing/ideas">Ideas without a campaign</ButtonLink>}
    >
      <Card flush>
        {list.isError && !campaigns ? (
          <ErrorState onRetry={() => list.refetch()} />
        ) : campaigns?.length === 0 ? (
          <EmptyState heading="No campaigns yet" action={addButton}>
            Start one for a launch, a sale or a festival.
          </EmptyState>
        ) : (
          <ResponsiveTable
            label="Campaigns"
            rows={campaigns}
            rowKey={(c) => c.id}
            loading={list.isPending}
            rowHref={(c) => `/marketing/campaigns/${c.id}`}
            columns={[
              {
                id: 'name',
                header: 'Campaign',
                cell: (c) => (
                  <>
                    {c.name}
                    {c.goal && <span className="block text-xs font-normal text-ink/60">{c.goal}</span>}
                  </>
                ),
              },
              { id: 'status', header: 'Status', cell: status },
              { id: 'dates', header: 'Dates', cell: (c) => formatDateRange(c.startDate, c.endDate) },
              { id: 'items', header: 'Items', cell: counts },
            ]}
            card={{
              primary: (c) => c.name,
              secondary: (c) => `${formatDateRange(c.startDate, c.endDate)} · ${counts(c)}`,
              trailing: status,
            }}
          />
        )}
      </Card>
    </Page>
  )
}
