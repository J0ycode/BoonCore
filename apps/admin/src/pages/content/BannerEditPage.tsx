import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { CheckboxField, ImageField, TextField } from '../../components/cms/fields.tsx'
import { Banner as Notice, Button, Card, DeleteDialog, ErrorState, LoadingState, Page, PageLayout } from '@boon/ui'
import { type Banner, type BannerInput, cmsKeys, deleteBanner, fetchBanner, isoToIstInput, istInputToIso, saveBanner } from '../../lib/cms.ts'

type Form = Omit<BannerInput, 'startsAt' | 'endsAt'> & { startsAt: string; endsAt: string }

const empty: Form = { heading: '', subtext: '', buttonLabel: '', buttonLink: '', imageUrl: '', mobileImageUrl: null, isActive: true, startsAt: '', endsAt: '' }

const toForm = (b: Banner): Form => ({ ...b, startsAt: isoToIstInput(b.startsAt), endsAt: isoToIstInput(b.endsAt) })

export function BannerEditPage() {
  const { id } = useParams()
  const bannerId = id ? Number(id) : undefined
  const banner = useQuery({ queryKey: [...cmsKeys.banners, bannerId], queryFn: () => fetchBanner(bannerId!), enabled: bannerId !== undefined })

  if (bannerId !== undefined && banner.isPending) return <LoadingState label="Loading banner…" />
  if (bannerId !== undefined && banner.isError) {
    return (
      <Page title="Banner" backTo="/content/banners" backLabel="Banners">
        <ErrorState message="Could not load this banner." onRetry={() => banner.refetch()} />
      </Page>
    )
  }
  return <BannerForm key={bannerId ?? 'new'} id={bannerId} initial={banner.data ? toForm(banner.data) : empty} />
}

function BannerForm({ id, initial }: { id?: number; initial: Form }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [form, setForm] = useState(initial)
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }))

  const save = useMutation({
    mutationFn: () => saveBanner(id, { ...form, startsAt: istInputToIso(form.startsAt), endsAt: istInputToIso(form.endsAt) }),
    onSuccess: (b) => {
      void qc.invalidateQueries({ queryKey: cmsKeys.banners })
      navigate(`/content/banners/${b.id}`, { replace: true })
    },
  })
  const [removing, setRemoving] = useState(false)
  const remove = useMutation({
    mutationFn: () => deleteBanner(id!),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: cmsKeys.banners })
      navigate('/content/banners')
    },
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate()
  }
  const error = (save.error ?? remove.error)?.message

  return (
    <Page title={id ? form.heading || 'Banner' : 'Add banner'} backTo="/content/banners" backLabel="Banners" narrow>
      <form onSubmit={onSubmit}>
        {error && (
          <div className="mb-4">
            <Notice title="Could not save the banner">{error}</Notice>
          </div>
        )}
        <PageLayout
          main={
            <>
              <Card title="Content">
                <div className="space-y-4">
                  <TextField label="Heading" required maxLength={120} value={form.heading} onChange={(v) => set('heading', v)} />
                  <TextField label="Subtext" maxLength={300} value={form.subtext} onChange={(v) => set('subtext', v)} />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField label="Button label" maxLength={40} value={form.buttonLabel} onChange={(v) => set('buttonLabel', v)} />
                    <TextField
                      label="Button link"
                      placeholder="/collections/sale"
                      hint="A shop path or a full https:// link"
                      value={form.buttonLink}
                      onChange={(v) => set('buttonLink', v)}
                    />
                  </div>
                </div>
              </Card>
              <Card title="Images">
                <div className="space-y-5">
                  <ImageField label="Desktop image" required hint="Wide image, about 1920 × 640" value={form.imageUrl || null} onChange={(url) => set('imageUrl', url ?? '')} />
                  <ImageField label="Mobile image (optional)" hint="Taller image, about 800 × 1000" value={form.mobileImageUrl} onChange={(url) => set('mobileImageUrl', url)} />
                </div>
              </Card>
            </>
          }
          aside={
            <>
              <Card title="Visibility">
                <div className="space-y-4">
                  <CheckboxField label="Active" checked={form.isActive} onChange={(v) => set('isActive', v)} />
                  <TextField label="Start (IST, optional)" type="datetime-local" value={form.startsAt} onChange={(v) => set('startsAt', v)} />
                  <TextField label="End (IST, optional)" type="datetime-local" value={form.endsAt} onChange={(v) => set('endsAt', v)} />
                </div>
              </Card>
              <div className="flex flex-wrap justify-between gap-2">
                {id && (
                  <>
                    <Button
                      variant="critical"
                      loading={remove.isPending}
                      loadingLabel="Deleting…"
                      onClick={() => setRemoving(true)}
                    >
                      Delete
                    </Button>
                    <DeleteDialog
                      open={removing}
                      onClose={() => setRemoving(false)}
                      title="Delete this banner"
                      credentials={false}
                      consequences={<p>The banner is removed from the website for good.</p>}
                      actionLabel="Delete banner"
                      onConfirm={async () => {
                        await remove.mutateAsync()
                      }}
                    />
                  </>
                )}
                <Button type="submit" variant="primary" loading={save.isPending} disabled={!form.imageUrl}>
                  Save
                </Button>
              </div>
            </>
          }
        />
      </form>
    </Page>
  )
}
