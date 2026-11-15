import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { CheckboxField, fieldClass, ImageField, MarkdownField, TextField } from '../../components/cms/fields.tsx'
import { Banner as Notice, Button, Card, DeleteDialog, ErrorState, LoadingState, Page } from '@boon/ui'
import {
  cmsKeys,
  deleteSection,
  fetchSection,
  saveSection,
  SECTION_TYPES,
  type Section,
  type SectionConfig,
  type SectionInput,
  type SectionType,
} from '../../lib/cms.ts'
import { categoriesQueryKey, collectionsQueryKey, fetchCategories, fetchCollections } from '../../lib/products.ts'

type Form = { type: SectionType; title: string; isActive: boolean; configs: SectionConfig }

const defaults: SectionConfig = {
  COLLECTION_PRODUCTS: { collectionId: 0, limit: 12 },
  CATEGORY_TILES: { categoryIds: [] },
  BANNER_STRIP: { text: '', linkLabel: '', link: '', imageUrl: null },
  RICH_TEXT: { body: '' },
}

const toForm = (s?: Section): Form =>
  s
    ? { type: s.type, title: s.title, isActive: s.isActive, configs: { ...defaults, [s.type]: s.config } }
    : { type: 'COLLECTION_PRODUCTS', title: '', isActive: true, configs: defaults }

const toInput = (f: Form): SectionInput => ({ type: f.type, title: f.title, isActive: f.isActive, config: f.configs[f.type] }) as SectionInput

export function SectionEditPage() {
  const { id } = useParams()
  const sectionId = id ? Number(id) : undefined
  const section = useQuery({ queryKey: [...cmsKeys.sections, sectionId], queryFn: () => fetchSection(sectionId!), enabled: sectionId !== undefined })

  if (sectionId !== undefined && section.isPending) return <LoadingState label="Loading section…" />
  if (sectionId !== undefined && section.isError) {
    return (
      <Page title="Section" backTo="/content/homepage" backLabel="Homepage">
        <ErrorState message="Could not load this section." onRetry={() => section.refetch()} />
      </Page>
    )
  }
  return <SectionForm key={sectionId ?? 'new'} id={sectionId} initial={toForm(section.data)} />
}

function SectionForm({ id, initial }: { id?: number; initial: Form }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [form, setForm] = useState(initial)
  const collections = useQuery({ queryKey: collectionsQueryKey, queryFn: fetchCollections, staleTime: 60_000 })
  const categories = useQuery({ queryKey: categoriesQueryKey, queryFn: fetchCategories, staleTime: 60_000 })

  const setConfig = <T extends SectionType>(type: T, patch: Partial<SectionConfig[T]>) =>
    setForm((f) => ({ ...f, configs: { ...f.configs, [type]: { ...f.configs[type], ...patch } } }))

  const save = useMutation({
    mutationFn: () => saveSection(id, toInput(form)),
    onSuccess: (s) => {
      void qc.invalidateQueries({ queryKey: cmsKeys.sections })
      navigate(`/content/homepage/${s.id}`, { replace: true })
    },
  })
  const [removing, setRemoving] = useState(false)
  const remove = useMutation({
    mutationFn: () => deleteSection(id!),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: cmsKeys.sections })
      navigate('/content/homepage')
    },
  })
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate()
  }
  const error = (save.error ?? remove.error)?.message
  const { COLLECTION_PRODUCTS: col, CATEGORY_TILES: tiles, BANNER_STRIP: strip, RICH_TEXT: rich } = form.configs

  const toggleCategory = (catId: number, on: boolean) =>
    setConfig('CATEGORY_TILES', { categoryIds: on ? [...tiles.categoryIds, catId] : tiles.categoryIds.filter((c) => c !== catId) })

  return (
    <Page title={id ? form.title || 'Section' : 'Add section'} backTo="/content/homepage" backLabel="Homepage" narrow>
      <form onSubmit={onSubmit} className="space-y-4">
        {error && <Notice title="Could not save the section">{error}</Notice>}
        <Card title="Section">
          <div className="space-y-4">
            <fieldset>
              <legend className="text-sm font-medium">Type</legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {SECTION_TYPES.map((t) => (
                  <label key={t.value} className={`flex gap-2 rounded-lg p-3 text-sm ring-1 ${form.type === t.value ? 'bg-indigo-50 ring-2 ring-indigo' : 'ring-line-strong'}`}>
                    <input
                      type="radio"
                      name="type"
                      value={t.value}
                      checked={form.type === t.value}
                      disabled={id !== undefined}
                      onChange={() => setForm((f) => ({ ...f, type: t.value }))}
                    />
                    <span>
                      <span className="block font-medium">{t.label}</span>
                      <span className="block text-xs text-ink/60">{t.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <TextField label="Title (optional)" maxLength={120} value={form.title} onChange={(v) => setForm((f) => ({ ...f, title: v }))} hint="Shown as the section heading on the shop" />
            <CheckboxField label="Visible on the shop" checked={form.isActive} onChange={(v) => setForm((f) => ({ ...f, isActive: v }))} />
          </div>
        </Card>

        <Card title="Settings">
          {form.type === 'COLLECTION_PRODUCTS' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium">
                Collection
                <select required className={fieldClass} value={col.collectionId || ''} onChange={(e) => setConfig('COLLECTION_PRODUCTS', { collectionId: Number(e.target.value) })}>
                  <option value="">Choose a collection</option>
                  {(collections.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <TextField label="Number of products (4–24)" type="number" value={String(col.limit)} onChange={(v) => setConfig('COLLECTION_PRODUCTS', { limit: Number(v) })} />
            </div>
          )}
          {form.type === 'CATEGORY_TILES' &&
            (categories.isPending ? (
              <LoadingState label="Loading categories…" />
            ) : categories.isError ? (
              <ErrorState onRetry={() => categories.refetch()} />
            ) : (
              <fieldset>
                <legend className="text-sm font-medium">Categories ({tiles.categoryIds.length} picked, shown in the order picked)</legend>
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  {categories.data.map((c) => (
                    <div key={c.id} className="space-y-1">
                      <CheckboxField label={c.name} checked={tiles.categoryIds.includes(c.id)} onChange={(on) => toggleCategory(c.id, on)} />
                      <div className="space-y-1 pl-6">
                        {c.children.map((child) => (
                          <CheckboxField key={child.id} label={child.name} checked={tiles.categoryIds.includes(child.id)} onChange={(on) => toggleCategory(child.id, on)} />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </fieldset>
            ))}
          {form.type === 'BANNER_STRIP' && (
            <div className="space-y-4">
              <TextField label="Text" required maxLength={200} value={strip.text} onChange={(v) => setConfig('BANNER_STRIP', { text: v })} />
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Button label" maxLength={40} value={strip.linkLabel} onChange={(v) => setConfig('BANNER_STRIP', { linkLabel: v })} />
                <TextField label="Button link" placeholder="/collections/sale" value={strip.link} onChange={(v) => setConfig('BANNER_STRIP', { link: v })} />
              </div>
              <ImageField label="Image (optional)" value={strip.imageUrl} onChange={(url) => setConfig('BANNER_STRIP', { imageUrl: url })} />
            </div>
          )}
          {form.type === 'RICH_TEXT' && <MarkdownField label="Text" value={rich.body} onChange={(v) => setConfig('RICH_TEXT', { body: v })} />}
        </Card>

        <div className="flex flex-wrap justify-between gap-2">
          {id ? (
            <>
              <Button variant="critical" loading={remove.isPending} loadingLabel="Deleting…" onClick={() => setRemoving(true)}>
                Delete
              </Button>
              <DeleteDialog
                open={removing}
                onClose={() => setRemoving(false)}
                title="Delete this section"
                credentials={false}
                consequences={<p>The section is removed from the website for good.</p>}
                actionLabel="Delete section"
                onConfirm={async () => {
                  await remove.mutateAsync()
                }}
              />
            </>
          ) : (
            <span />
          )}
          <Button type="submit" variant="primary" loading={save.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Page>
  )
}
