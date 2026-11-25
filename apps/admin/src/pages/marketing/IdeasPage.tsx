import { Page } from '@boon/ui'
import { Agenda } from './Agenda.tsx'

/** Items that belong to no campaign: loose ideas and one-off posts. */
export function IdeasPage() {
  return (
    <Page title="Ideas without a campaign" backTo="/marketing" backLabel="Marketing">
      <Agenda campaignId="none" newItemHref="/marketing/items/new" />
    </Page>
  )
}
