import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Banner, Button, Card, Checkbox, ErrorState, Field, LoadingState, Page, ResponsiveTable, StatusBadge, Textarea } from '@boon/ui'
import { errorMessage } from '../../components/shared.tsx'
import { formatDateTime } from '../../lib/format.ts'
import { dailySummaryKey, fetchDailySummary, saveDailySummary, sendDailySummaryTest, type DailySummaryConfig, type JobRun } from '../../lib/system.ts'

type Draft = { enabled: boolean; recipients: string }
const toDraft = (c: DailySummaryConfig): Draft => ({ enabled: c.enabled, recipients: c.recipients.join(', ') })

export function DailyEmailPage() {
  const queryClient = useQueryClient()
  const data = useQuery({ queryKey: dailySummaryKey, queryFn: fetchDailySummary })
  // Edits live in a draft until saved; with no draft the form shows the saved values.
  const [draft, setDraft] = useState<Draft | null>(null)
  const save = useMutation({
    mutationFn: (d: Draft) => saveDailySummary(d.enabled, d.recipients),
    onSuccess: () => {
      setDraft(null)
      return queryClient.invalidateQueries({ queryKey: dailySummaryKey })
    },
  })
  const test = useMutation({ mutationFn: sendDailySummaryTest })

  if (data.isPending) return <Page title="Daily email"><LoadingState /></Page>
  if (data.isError) return <Page title="Daily email"><ErrorState onRetry={() => data.refetch()} /></Page>
  const { config, runs } = data.data
  const form = draft ?? toDraft(config)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate(form)
  }

  return (
    <Page
      title="Daily email"
      subtitle="At 21:30 IST every day: sales per shop and online, top products, orders to pack, low stock, refunds to do, attendance and notable staff activity (discounts above the cap, cash withdrawals, voids, warnings)."
    >
      {!config.smtpConfigured && (
        <Banner tone="warning" title="Email is not set up">
          Nothing is sent until a developer fills in Service keys › Email (SMTP). For Gmail: host smtp.gmail.com, port 465, TLS on, the Gmail address as
          username and a Google App Password.
        </Banner>
      )}
      <Card title="Settings">
        <form onSubmit={submit} className="space-y-4">
          {save.isError && <Banner tone="critical">{errorMessage(save.error)}</Banner>}
          {save.isSuccess && !draft && <Banner tone="success">Saved.</Banner>}
          <Checkbox label="Send the daily summary email" checked={form.enabled} onChange={(e) => setDraft({ ...form, enabled: e.target.checked })} />
          <Field
            label="Recipients"
            help={`Email addresses separated by commas. Leave empty to send to the owners: ${config.defaultRecipients.join(', ') || 'no owner has an email yet'}.`}
          >
            <Textarea rows={2} value={form.recipients} onChange={(e) => setDraft({ ...form, recipients: e.target.value })} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={!draft} loading={save.isPending} loadingLabel="Saving…">Save</Button>
            {draft && <Button onClick={() => setDraft(null)}>Discard changes</Button>}
          </div>
        </form>
      </Card>
      <Card title="Send a test" subtitle={`Sends today's figures so far to: ${config.effectiveRecipients.join(', ') || 'nobody yet'}. It does not stop tonight's email.`}>
        <div className="space-y-3">
          {test.isError && <Banner tone="critical">{errorMessage(test.error)}</Banner>}
          {test.isSuccess && <Banner tone="success">Sent to {test.data.sentTo.join(', ')}.</Banner>}
          <Button onClick={() => test.mutate()} loading={test.isPending} loadingLabel="Sending…" disabled={!config.smtpConfigured}>
            Send test now
          </Button>
        </div>
      </Card>
      <Card title="Recent sends" flush>
        <ResponsiveTable<JobRun>
          label="Recent daily emails"
          rows={runs}
          rowKey={(r) => r.id}
          empty="No daily email sent yet."
          columns={[
            { id: 'day', header: 'Day', cell: (r) => r.runKey },
            { id: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status === 'OK' ? 'sent' : r.status.toLowerCase()} /> },
            { id: 'at', header: 'At', cell: (r) => formatDateTime(r.startedAt) },
            { id: 'detail', header: 'Detail', cell: (r) => r.detail ?? '' },
          ]}
          card={{ primary: (r) => r.runKey, secondary: (r) => r.detail ?? '', trailing: (r) => <StatusBadge status={r.status === 'OK' ? 'sent' : r.status.toLowerCase()} /> }}
        />
      </Card>
    </Page>
  )
}
