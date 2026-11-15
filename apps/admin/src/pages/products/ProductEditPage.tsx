import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type ChangeEvent, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { Badge, Banner, Button, Card, controlClass, DeleteButton, ErrorState, LoadingState, Page, PageLayout } from '@boon/ui'
import { ProductDeleteDialog, useCanDelete } from '../../components/ProductDeleteDialog.tsx'
import { Thumb } from '../../components/Thumb.tsx'
import { formatPaise } from '../../lib/format.ts'
import { reserveLabel, storeSystemUrl } from '../../lib/pipeline.ts'
import {
  categoriesQueryKey,
  collectionsQueryKey,
  deleteProductImage,
  fetchCategories,
  fetchCollections,
  fetchProduct,
  productQueryKey,
  productsQueryKey,
  reorderProductImages,
  updateWebsiteContent,
  uploadProductImages,
  WEBSITE_STATUS_LABEL,
  type Product,
  type WebsiteContentInput,
  type WebsiteStatus,
} from '../../lib/products.ts'
import { SizesTable } from './SizesTable.tsx'

const fieldClass = `${controlClass} mt-1 w-full py-2`
const NEW_CATEGORY = 'new'

type FormState = {
  description: string
  websiteStatus: WebsiteStatus
  category: string
  newSubName: string
  newSubParent: string
  collectionIds: number[]
}

const toForm = (product: Product): FormState => ({
  description: product.description,
  websiteStatus: product.websiteStatus,
  category: String(product.categoryId),
  newSubName: '',
  newSubParent: '',
  collectionIds: product.collections.map((c) => c.id),
})

/** Builds the API body, or returns the first problem a person can fix in the form. */
function toInput(form: FormState): WebsiteContentInput | string {
  const base = { description: form.description.trim(), websiteStatus: form.websiteStatus, collectionIds: form.collectionIds }
  if (form.category === NEW_CATEGORY) {
    if (form.newSubName.trim().length < 2) return 'Enter a name for the new subcategory.'
    if (!form.newSubParent) return 'Choose the main category for the new subcategory.'
    return { ...base, newSubcategory: { name: form.newSubName.trim(), parentId: Number(form.newSubParent) } }
  }
  if (!form.category) return 'Choose a category.'
  return { ...base, categoryId: Number(form.category) }
}

/** Website content editor. Sizes, SKUs and prices are read-only here; they are edited in the store system. */
export function ProductEditPage() {
  const { id } = useParams()
  const productId = Number(id)
  const valid = Number.isInteger(productId) && productId > 0
  const product = useQuery({ queryKey: productQueryKey(productId), queryFn: () => fetchProduct(productId), enabled: valid })

  if (!valid) {
    return <Page title="Product" backTo="/products" backLabel="Products"><ErrorState message="This product does not exist." /></Page>
  }
  if (product.isPending) return <LoadingState label="Loading product…" />
  if (product.isError) {
    return (
      <Page title="Product" backTo="/products" backLabel="Products">
        <ErrorState onRetry={() => product.refetch()} />
      </Page>
    )
  }
  return <ProductForm key={`${product.data.id}:${product.data.updatedAt}`} product={product.data} />
}

function ProductForm({ product }: { product: Product }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const formId = useId()
  const [initial] = useState(() => toForm(product))
  const [form, setForm] = useState(initial)
  const [formError, setFormError] = useState<string | null>(null)
  const categories = useQuery({ queryKey: categoriesQueryKey, queryFn: fetchCategories, staleTime: 60_000 })
  const collections = useQuery({ queryKey: collectionsQueryKey, queryFn: fetchCollections, staleTime: 60_000 })
  const isOwner = useCanDelete()
  const [deleteOpen, setDeleteOpen] = useState(false)

  const dirty = JSON.stringify(form) !== JSON.stringify(initial)
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }))

  const save = useMutation({
    mutationFn: (input: WebsiteContentInput) => updateWebsiteContent(product.id, input),
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: productsQueryKey })
      if (form.category === NEW_CATEGORY) queryClient.invalidateQueries({ queryKey: categoriesQueryKey })
      queryClient.setQueryData(productQueryKey(saved.id), saved)
    },
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const input = toInput(form)
    if (typeof input === 'string') {
      setFormError(input)
      return
    }
    setFormError(null)
    save.mutate(input)
  }

  const error = formError ?? (save.error ? save.error.message : null)

  return (
    <Page
      title={product.name}
      backTo="/products"
      backLabel="Products"
      titleMeta={
        product.isActive ? (
          <Badge tone={product.websiteStatus === 'LIVE' ? 'success' : product.websiteStatus === 'DRAFT' ? 'info' : 'neutral'}>
            {WEBSITE_STATUS_LABEL[product.websiteStatus]}
          </Badge>
        ) : (
          <Badge tone="neutral">Archived</Badge>
        )
      }
      secondaryActions={isOwner && <DeleteButton size="md" name={product.name} onClick={() => setDeleteOpen(true)} />}
    >
      <ProductDeleteDialog
        product={deleteOpen ? { id: product.id, name: product.name } : null}
        onClose={() => setDeleteOpen(false)}
        onDone={(outcome) => {
          if (outcome === 'deleted') navigate('/products', { replace: true })
          void queryClient.invalidateQueries({ queryKey: productsQueryKey })
        }}
      />
      <form id={formId} onSubmit={onSubmit} noValidate className="pb-24">
        {error && <div className="mb-4"><Banner title="Could not save the product">{error}</Banner></div>}
        <PageLayout
          main={
            <div className="space-y-4">
              <Card title="Description">
                <p className="text-xs text-ink/60">URL: /products/{product.slug}</p>
                <label className="mt-3 block text-sm font-medium">
                  Description
                  <textarea rows={6} className={fieldClass} value={form.description} onChange={(e) => set('description', e.target.value)} />
                </label>
              </Card>

              <ImagesCard product={product} />

              <Card
                title="Sizes and prices"
                flush
                actions={
                  <a href={storeSystemUrl(`/products/${product.id}`)} target="_blank" rel="noreferrer" className="rounded-lg px-3 py-1.5 text-sm font-medium text-indigo hover:bg-indigo/10">
                    Edit sizes &amp; prices in the store system
                  </a>
                }
              >
                <SizesTable rows={product.variants} caption="Sizes and prices (read-only)" />
                <p className="border-t border-line px-4 py-3 text-xs text-ink/60">
                  Website qty is the stock at the store and every open shop, minus {product.websiteReserve === 0 ? 'nothing (full stock online)' : `${product.websiteReserve} kept back for the shops`}.
                  Change stock, sizes and prices in the store system.
                </p>
              </Card>
            </div>
          }
          aside={
            <div className="space-y-4">
              <Card title="Website status">
                <label className="block text-sm font-medium">
                  Status
                  <select className={fieldClass} value={form.websiteStatus} onChange={(e) => set('websiteStatus', e.target.value as WebsiteStatus)}>
                    <option value="LIVE" disabled={!product.isActive}>Live (visible in the shop)</option>
                    <option value="DRAFT">Draft (hidden)</option>
                    <option value="NOT_LISTED">Not listed</option>
                  </select>
                </label>
                {!product.isActive && <p className="mt-1 text-xs text-ink/60">Archived products cannot be published.</p>}
                <p className="mt-3 text-sm">
                  <span className="font-medium">Keep back for shops:</span> {reserveLabel(product.websiteReserve)}
                </p>
              </Card>

              <Card title="Organisation">
                <label className="block text-sm font-medium">
                  Category
                  <select className={fieldClass} value={form.category} onChange={(e) => set('category', e.target.value)}>
                    <option value="">Choose a category</option>
                    {categories.data?.map((root) => (
                      <optgroup key={root.id} label={root.name}>
                        <option value={root.id}>{root.name}</option>
                        {root.children.map((c) => (
                          <option key={c.id} value={c.id}>{root.name} › {c.name}</option>
                        ))}
                      </optgroup>
                    ))}
                    <option value={NEW_CATEGORY}>+ Create subcategory…</option>
                  </select>
                </label>
                {categories.isError && <p className="mt-1 text-xs text-critical">Could not load categories.</p>}
                {form.category === NEW_CATEGORY && (
                  <fieldset className="mt-3 rounded-lg border border-line bg-mist/60 p-3">
                    <legend className="px-1 text-xs font-medium text-ink/70">New subcategory</legend>
                    <label className="block text-sm">
                      Name
                      <input className={fieldClass} value={form.newSubName} onChange={(e) => set('newSubName', e.target.value)} />
                    </label>
                    <label className="mt-2 block text-sm">
                      Inside
                      <select className={fieldClass} value={form.newSubParent} onChange={(e) => set('newSubParent', e.target.value)}>
                        <option value="">Choose a main category</option>
                        {categories.data?.map((root) => (
                          <option key={root.id} value={root.id}>{root.name}</option>
                        ))}
                      </select>
                    </label>
                  </fieldset>
                )}

                <fieldset className="mt-4">
                  <legend className="text-sm font-medium">Collections</legend>
                  {collections.isPending ? (
                    <p className="mt-1 text-xs text-ink/60">Loading collections…</p>
                  ) : collections.isError ? (
                    <p className="mt-1 text-xs text-critical">Could not load collections.</p>
                  ) : collections.data.length === 0 ? (
                    <p className="mt-1 text-xs text-ink/60">No collections yet.</p>
                  ) : (
                    <ul className="mt-1 space-y-1">
                      {collections.data.map((c) => (
                        <li key={c.id}>
                          <label className="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={form.collectionIds.includes(c.id)}
                              onChange={(e) =>
                                set(
                                  'collectionIds',
                                  e.target.checked ? [...form.collectionIds, c.id] : form.collectionIds.filter((x) => x !== c.id),
                                )
                              }
                            />
                            {c.name}
                          </label>
                        </li>
                      ))}
                    </ul>
                  )}
                </fieldset>
              </Card>

              <Card title="Pricing">
                <p className="text-sm">
                  From <span className="font-medium">{formatPaise(product.price)}</span>
                  {product.mrp > product.price && <span className="ml-2 text-ink/50 line-through">{formatPaise(product.mrp)}</span>}
                </p>
                <p className="mt-1 text-xs text-ink/60">From the cheapest active size, set in the store system.</p>
              </Card>
            </div>
          }
        />
      </form>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-night text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <p className="text-sm" aria-live="polite">{dirty ? 'Unsaved changes' : 'No changes'}</p>
          <div className="flex gap-2">
            <Button
              className="border-white/30 bg-transparent text-white hover:bg-white/10"
              disabled={!dirty || save.isPending}
              onClick={() => {
                setForm(initial)
                setFormError(null)
              }}
            >
              Discard
            </Button>
            <Button type="submit" form={formId} variant="primary" className="bg-white text-night hover:bg-white/90" loading={save.isPending} loadingLabel="Saving…" disabled={!dirty}>
              Save
            </Button>
          </div>
        </div>
      </div>
    </Page>
  )
}

const MAX_IMAGES = 10
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

function ImagesCard({ product }: { product: Product }) {
  const queryClient = useQueryClient()
  const inputId = useId()
  const [localError, setLocalError] = useState<string | null>(null)
  const onSaved = (saved: Product) => {
    queryClient.setQueryData(productQueryKey(saved.id), (old: Product | undefined) => (old ? { ...old, images: saved.images } : saved))
    queryClient.invalidateQueries({ queryKey: productsQueryKey })
  }
  const upload = useMutation({ mutationFn: (files: File[]) => uploadProductImages(product.id, files), onSuccess: onSaved })
  const reorder = useMutation({ mutationFn: (ids: number[]) => reorderProductImages(product.id, ids), onSuccess: onSaved })
  const remove = useMutation({ mutationFn: (imageId: number) => deleteProductImage(product.id, imageId), onSuccess: onSaved })
  const busy = upload.isPending || reorder.isPending || remove.isPending
  const images = product.images
  const error = localError ?? (upload.error ?? reorder.error ?? remove.error)?.message ?? null

  const onFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length === 0) return
    if (images.length + files.length > MAX_IMAGES) return setLocalError(`A product can have at most ${MAX_IMAGES} images.`)
    if (files.some((f) => f.size > MAX_IMAGE_BYTES)) return setLocalError('Each image must be 5 MB or smaller.')
    setLocalError(null)
    upload.mutate(files)
  }

  const move = (index: number, by: -1 | 1) => {
    const ids = images.map((img) => img.id)
    const [id] = ids.splice(index, 1)
    ids.splice(index + by, 0, id)
    reorder.mutate(ids)
  }

  return (
    <Card
      title="Images"
      actions={
        images.length < MAX_IMAGES && (
          <label htmlFor={inputId} className="cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium text-indigo hover:bg-indigo/10 has-focus-visible:outline-2 has-focus-visible:outline-sky">
            {upload.isPending ? 'Uploading…' : 'Upload images'}
            <input id={inputId} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={busy} onChange={onFiles} />
          </label>
        )
      }
    >
      {error && <div className="mb-3"><Banner>{error}</Banner></div>}
      {images.length === 0 ? (
        <p className="text-sm text-ink/60">No images yet. JPEG, PNG or WebP, up to 5 MB each, {MAX_IMAGES} per product.</p>
      ) : (
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {images.map((img, i) => (
            <li key={img.id} className="rounded-lg border border-line bg-white p-2">
              <Thumb url={img.url} variants={img.variants} alt={img.alt} loading="lazy" className="aspect-square w-full rounded-md object-cover" />
              <div className="mt-2 flex items-center justify-between gap-1 text-xs">
                <span className="text-ink/60">{i === 0 ? 'Main' : `#${i + 1}`}</span>
                <span className="flex">
                  <Button variant="plain" className="px-2 py-1" aria-label={`Move image ${i + 1} earlier`} disabled={busy || i === 0} onClick={() => move(i, -1)}>←</Button>
                  <Button variant="plain" className="px-2 py-1" aria-label={`Move image ${i + 1} later`} disabled={busy || i === images.length - 1} onClick={() => move(i, 1)}>→</Button>
                  <Button variant="plain" className="px-2 py-1 text-critical" aria-label={`Delete image ${i + 1}`} disabled={busy} onClick={() => remove.mutate(img.id)}>Delete</Button>
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  )
}
