import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { MarkdownField, MoveButtons, TextField } from '../../components/cms/fields.tsx'
import { Thumb } from '../../components/Thumb.tsx'
import {
  Banner as Notice,
  Button,
  Card,
  Checkbox,
  DeleteDialog,
  ErrorState,
  Field,
  Input,
  LoadingState,
  Page,
  PageLayout,
  Select,
  StickyActionBar,
} from '@boon/ui'
import {
  channelLabels,
  channels,
  deleteItem,
  fetchAssets,
  fetchCampaigns,
  fetchItem,
  itemStatuses,
  itemStatusLabels,
  itemTypes,
  marketingKeys,
  saveItem,
  typeLabels,
  uploadAsset,
  type Asset,
  type Channel,
  type Item,
  type ItemInput,
  type ItemStatus,
  type ItemType,
} from '../../lib/marketing.ts'

type Form = Omit<ItemInput, 'assetIds'> & { assets: Asset[] }

export function ItemEditPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const itemId = id ? Number(id) : undefined
  const detail = useQuery({ queryKey: marketingKeys.item(itemId ?? 0), queryFn: () => fetchItem(itemId!), enabled: itemId !== undefined })

  if (itemId !== undefined && detail.isPending) return <LoadingState label="Loading item…" />
  if (itemId !== undefined && !detail.data) {
    return (
      <Page title="Marketing item" backTo="/marketing" backLabel="Marketing">
        <ErrorState message="Could not load this item." onRetry={() => detail.refetch()} />
      </Page>
    )
  }
  const fromCampaign = Number(params.get('campaignId')) || null
  return <ItemForm key={itemId ?? 'new'} id={itemId} initial={detail.data ? toForm(detail.data) : emptyForm(fromCampaign)} />
}

const toForm = (i: Item): Form => ({
  campaignId: i.campaignId,
  type: i.type,
  title: i.title,
  channels: i.channels,
  scheduledFor: i.scheduledFor,
  body: i.body,
  bodyMl: i.bodyMl,
  hashtags: i.hashtags,
  status: i.status,
  assets: i.assets,
})
const emptyForm = (campaignId: number | null): Form => ({
  campaignId,
  type: 'POST',
  title: '',
  channels: [],
  scheduledFor: null,
  body: '',
  bodyMl: null,
  hashtags: null,
  status: 'DRAFT',
  assets: [],
})

function ItemForm({ id, initial }: { id?: number; initial: Form }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [form, setForm] = useState(initial)
  const [problem, setProblem] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const campaigns = useQuery({ queryKey: marketingKeys.campaigns, queryFn: fetchCampaigns })
  const library = useQuery({ queryKey: marketingKeys.assets, queryFn: fetchAssets })
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setProblem(null)
    setForm((f) => ({ ...f, [key]: value }))
  }
  const back = form.campaignId ? `/marketing/campaigns/${form.campaignId}` : '/marketing/ideas'

  const save = useMutation({
    mutationFn: () => {
      const { assets, ...rest } = form
      return saveItem(id, { ...rest, assetIds: assets.map((a) => a.id) })
    },
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: marketingKeys.all })
      navigate(saved.campaignId ? `/marketing/campaigns/${saved.campaignId}` : '/marketing/ideas', { replace: true })
    },
  })
  const remove = useMutation({
    mutationFn: () => deleteItem(id!),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: marketingKeys.all })
      navigate(back)
    },
  })

  const upload = async (files: FileList | null) => {
    if (!files?.length) return
    setUploading(true)
    setProblem(null)
    try {
      const added: Asset[] = []
      for (const file of Array.from(files)) added.push(await uploadAsset(file))
      setForm((f) => ({ ...f, assets: [...f.assets, ...added] }))
      void qc.invalidateQueries({ queryKey: marketingKeys.assets })
    } catch (err) {
      setProblem(err instanceof Error && err.message ? err.message : 'Upload failed')
    } finally {
      setUploading(false)
    }
  }
  const move = (index: number, step: -1 | 1) => {
    const next = [...form.assets]
    ;[next[index], next[index + step]] = [next[index + step], next[index]]
    set('assets', next)
  }
  const toggleChannel = (c: Channel, on: boolean) => set('channels', on ? [...form.channels, c] : form.channels.filter((x) => x !== c))

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!form.title.trim()) return setProblem('Give the item a title.')
    save.mutate()
  }
  const error = problem ?? (save.error ?? remove.error)?.message
  const attached = new Set(form.assets.map((a) => a.id))
  const unattached = library.data?.filter((a) => !attached.has(a.id)) ?? []

  return (
    <Page title={id ? 'Edit item' : 'New item'} backTo={back} backLabel="Back">
      <form onSubmit={onSubmit} noValidate>
        {error && (
          <div className="mb-4" role="alert">
            <Notice title="Could not save the item">{error}</Notice>
          </div>
        )}
        <PageLayout
          main={
            <>
              <Card title="Content">
                <div className="space-y-4">
                  <TextField label="Title" required maxLength={160} value={form.title} onChange={(v) => set('title', v)} />
                  <MarkdownField label="Text (English)" value={form.body} onChange={(v) => set('body', v)} />
                  <div lang="ml">
                    <MarkdownField label="Text (Malayalam, optional)" rows={8} value={form.bodyMl ?? ''} onChange={(v) => set('bodyMl', v || null)} />
                  </div>
                  <TextField
                    label="Hashtags (optional)"
                    maxLength={1000}
                    placeholder="#BoonBaby #KeralaMoms"
                    hint='"Copy caption" adds these after the text.'
                    value={form.hashtags ?? ''}
                    onChange={(v) => set('hashtags', v || null)}
                  />
                </div>
              </Card>
              <Card title="Images">
                <div className="space-y-4">
                  {form.assets.length > 0 && (
                    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {form.assets.map((a, i) => (
                        <li key={a.id} className="space-y-2">
                          <Thumb url={a.url} alt={`Image ${i + 1}: ${a.fileName}`} className="aspect-square w-full rounded-lg object-cover ring-1 ring-line" />
                          <div className="flex flex-wrap items-center gap-1">
                            <MoveButtons label={`image ${i + 1}`} index={i} count={form.assets.length} onMove={(step) => move(i, step)} />
                            <Button size="sm" variant="plain" onClick={() => set('assets', form.assets.filter((x) => x.id !== a.id))}>
                              Remove<span className="sr-only"> image {i + 1}</span>
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Field label="Upload images" help="JPEG, PNG or WebP, up to 5 MB each.">
                    <Input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={uploading} onChange={(e) => {
                      void upload(e.target.files)
                      e.target.value = ''
                    }} />
                  </Field>
                  {uploading && <p role="status" className="text-sm text-ink/60">Uploading…</p>}
                  {unattached.length > 0 && (
                    <details>
                      <summary className="cursor-pointer text-sm font-medium">Choose from the image library ({unattached.length})</summary>
                      <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                        {unattached.map((a) => (
                          <li key={a.id}>
                            <button
                              type="button"
                              onClick={() => set('assets', [...form.assets, a])}
                              className="block w-full rounded-lg ring-1 ring-line focus-visible:outline-2 focus-visible:outline-offset-2"
                            >
                              <Thumb url={a.url} alt={`Attach ${a.fileName}`} loading="lazy" className="aspect-square w-full rounded-lg object-cover" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              </Card>
            </>
          }
          aside={
            <Card title="Details">
              <div className="space-y-4">
                <Field label="Campaign">
                  <Select value={form.campaignId ?? ''} onChange={(e) => set('campaignId', Number(e.target.value) || null)}>
                    <option value="">No campaign</option>
                    {campaigns.data?.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Type">
                  <Select value={form.type} onChange={(e) => set('type', e.target.value as ItemType)}>
                    {itemTypes.map((t) => (
                      <option key={t} value={t}>{typeLabels[t]}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Date (IST, optional)">
                  <Input type="date" value={form.scheduledFor ?? ''} onChange={(e) => set('scheduledFor', e.target.value || null)} />
                </Field>
                <Field label="Status">
                  <Select value={form.status} onChange={(e) => set('status', e.target.value as ItemStatus)}>
                    {itemStatuses.map((s) => (
                      <option key={s} value={s}>{itemStatusLabels[s]}</option>
                    ))}
                  </Select>
                </Field>
                <fieldset>
                  <legend className="text-sm font-medium">Channels</legend>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {channels.map((c) => (
                      <Checkbox key={c} label={channelLabels[c]} checked={form.channels.includes(c)} onChange={(e) => toggleChannel(c, e.target.checked)} />
                    ))}
                  </div>
                </fieldset>
              </div>
            </Card>
          }
        />
        <StickyActionBar>
          {id && (
            <>
              <Button variant="critical" loading={remove.isPending} loadingLabel="Deleting…" onClick={() => setRemoving(true)}>
                Delete
              </Button>
              <DeleteDialog
                open={removing}
                onClose={() => setRemoving(false)}
                title="Delete this item"
                credentials={false}
                consequences={<p>The item is removed for good. Its images stay in the image library.</p>}
                actionLabel="Delete item"
                onConfirm={async () => {
                  await remove.mutateAsync()
                }}
              />
            </>
          )}
          <Button type="submit" variant="primary" loading={save.isPending} loadingLabel="Saving…" disabled={uploading}>
            {id ? 'Save' : 'Add item'}
          </Button>
        </StickyActionBar>
      </form>
    </Page>
  )
}
