import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { MarkdownField, TextField } from '../../components/cms/fields.tsx'
import { Banner as Notice, Button, Card, DeleteDialog, ErrorState, Field, Input, LoadingState, Page, Select, StickyActionBar } from '@boon/ui'
import {
  campaignStatuses,
  campaignStatusLabels,
  deleteCampaign,
  fetchCampaign,
  istToday,
  marketingKeys,
  saveCampaign,
  type CampaignInput,
  type CampaignStatus,
} from '../../lib/marketing.ts'

export function CampaignEditPage() {
  const { id } = useParams()
  const campaignId = id ? Number(id) : undefined
  const detail = useQuery({ queryKey: marketingKeys.campaign(campaignId ?? 0), queryFn: () => fetchCampaign(campaignId!), enabled: campaignId !== undefined })

  if (campaignId !== undefined && detail.isPending) return <LoadingState label="Loading campaign…" />
  if (campaignId !== undefined && !detail.data) {
    return (
      <Page title="Campaign" backTo="/marketing" backLabel="Marketing">
        <ErrorState message="Could not load this campaign." onRetry={() => detail.refetch()} />
      </Page>
    )
  }
  const c = detail.data
  const initial: CampaignInput = c
    ? { name: c.name, startDate: c.startDate, endDate: c.endDate, goal: c.goal, notes: c.notes, status: c.status }
    : { name: '', startDate: istToday(), endDate: istToday(), goal: null, notes: null, status: 'PLANNING' }
  return <CampaignForm key={campaignId ?? 'new'} id={campaignId} initial={initial} />
}

function CampaignForm({ id, initial }: { id?: number; initial: CampaignInput }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [form, setForm] = useState(initial)
  const [problem, setProblem] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const set = <K extends keyof CampaignInput>(key: K, value: CampaignInput[K]) => {
    setProblem(null)
    setForm((f) => ({ ...f, [key]: value }))
  }
  const save = useMutation({
    mutationFn: () => saveCampaign(id, form),
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: marketingKeys.all })
      navigate(`/marketing/campaigns/${saved.id}`, { replace: true })
    },
  })
  const remove = useMutation({
    mutationFn: () => deleteCampaign(id!),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: marketingKeys.all })
      navigate('/marketing')
    },
  })
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!form.name.trim()) return setProblem('Give the campaign a name.')
    if (!form.startDate || !form.endDate) return setProblem('Choose a start and an end date.')
    if (form.endDate < form.startDate) return setProblem('The end date cannot be before the start date.')
    save.mutate()
  }
  const error = problem ?? (save.error ?? remove.error)?.message
  const back = id ? `/marketing/campaigns/${id}` : '/marketing'

  return (
    <Page title={id ? 'Edit campaign' : 'New campaign'} backTo={back} backLabel={id ? 'Campaign' : 'Marketing'}>
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {error && (
          <div role="alert">
            <Notice title="Could not save the campaign">{error}</Notice>
          </div>
        )}
        <Card title="Campaign">
          <div className="space-y-4">
            <TextField label="Name" required maxLength={120} value={form.name} onChange={(v) => set('name', v)} />
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Start date (IST)">
                <Input type="date" required value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
              </Field>
              <Field label="End date (IST)">
                <Input type="date" required value={form.endDate} onChange={(e) => set('endDate', e.target.value)} />
              </Field>
              <Field label="Status">
                <Select value={form.status} onChange={(e) => set('status', e.target.value as CampaignStatus)}>
                  {campaignStatuses.map((s) => (
                    <option key={s} value={s}>{campaignStatusLabels[s]}</option>
                  ))}
                </Select>
              </Field>
            </div>
            <TextField label="Goal (optional)" maxLength={500} value={form.goal ?? ''} onChange={(v) => set('goal', v || null)} />
          </div>
        </Card>
        <Card title="Notes">
          <MarkdownField label="Notes (optional)" rows={10} value={form.notes ?? ''} onChange={(v) => set('notes', v || null)} />
        </Card>
        <StickyActionBar>
          {id && (
            <>
              <Button variant="critical" loading={remove.isPending} loadingLabel="Deleting…" onClick={() => setRemoving(true)}>
                Delete
              </Button>
              <DeleteDialog
                open={removing}
                onClose={() => setRemoving(false)}
                title="Delete this campaign"
                credentials={false}
                consequences={<p>The campaign is removed. Its items and images are kept under "Ideas without a campaign".</p>}
                actionLabel="Delete campaign"
                onConfirm={async () => {
                  await remove.mutateAsync()
                }}
              />
            </>
          )}
          <Button type="submit" variant="primary" loading={save.isPending} loadingLabel="Saving…">
            {id ? 'Save' : 'Create campaign'}
          </Button>
        </StickyActionBar>
      </form>
    </Page>
  )
}
