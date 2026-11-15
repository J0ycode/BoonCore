import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type ChangeEvent, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { Badge, Banner, Button, Card, controlClass, DeleteButton, ErrorState, LoadingState, Page, PageLayout } from '@boon/ui'
import { ProductDeleteDialog, useCanDelete } from '../../components/ProductDeleteDialog.tsx'
import { Thumb } from '../../components/Thumb.tsx'
import { formatPaise, parseRupees } from '../../lib/format.ts'
import {
  AGE_BANDS,
  GENDERS,
  categoriesQueryKey,
  collectionsQueryKey,
  createProduct,
  deleteProductImage,
  fetchCategories,
  fetchCollections,
  fetchProduct,
  productQueryKey,
  productsQueryKey,
  reorderProductImages,
  updateProduct,
  uploadProductImages,
  type AgeBand,
  type Gender,
  type Product,
  type ProductInput,
} from '../../lib/products.ts'

const fieldClass = `${controlClass} mt-1 w-full py-2`
const cellInput = 'w-full rounded-md border border-line-strong bg-white px-2 py-1 text-sm'
const NEW_CATEGORY = 'new'

type VariantRow = {
  rowKey: string
  id?: number
  sku: string
  label: string
  ageBand: AgeBand | ''
  mrp: string
  price: string
  barcode: string
  isActive: boolean
  stock: number
}

type FormState = {
  name: string
  description: string
  gender: Gender
  isActive: boolean
  category: string
  newSubName: string
  newSubParent: string
  collectionIds: number[]
  variants: VariantRow[]
}

const rupees = (paise: number) => String(paise / 100)

const blankVariant = (): VariantRow => ({
  rowKey: crypto.randomUUID(),
  sku: '',
  label: '',
  ageBand: '',
  mrp: '',
  price: '',
  barcode: '',
  isActive: true,
  stock: 0,
})

function toForm(product?: Product): FormState {
  if (!product) {
    return {
      name: '',
      description: '',
      gender: 'UNISEX',
      isActive: true,
      category: '',
      newSubName: '',
      newSubParent: '',
      collectionIds: [],
      variants: [blankVariant()],
    }
  }
  return {
    name: product.name,
    description: product.description,
    gender: product.gender,
    isActive: product.isActive,
    category: String(product.categoryId),
    newSubName: '',
    newSubParent: '',
    collectionIds: product.collections.map((c) => c.id),
    variants: product.variants.map((v) => ({
      rowKey: `v${v.id}`,
      id: v.id,
      sku: v.sku,
      label: v.label,
      ageBand: v.ageBand ?? '',
      mrp: rupees(v.mrp),
      price: rupees(v.price),
      barcode: v.barcode ?? '',
      isActive: v.isActive,
      stock: v.inventory.find((l) => l.location.code === 'WEB')?.quantity ?? 0,
    })),
  }
}

/** Builds the API body, or returns the first problem a person can fix in the form. */
function toInput(form: FormState): ProductInput | string {
  if (form.name.trim().length < 2) return 'Enter a product name.'
  if (form.variants.length === 0) return 'Add at least one variant.'
  const variants = []
  for (const [i, v] of form.variants.entries()) {
    const mrp = parseRupees(v.mrp)
    const price = parseRupees(v.price)
    const row = `Variant ${i + 1}`
    if (!v.sku.trim() || !v.label.trim()) return `${row}: enter a SKU and a label.`
    if (mrp === null || price === null) return `${row}: enter MRP and price in rupees, e.g. 799 or 799.50.`
    if (price > mrp) return `${row}: price cannot be above MRP.`
    variants.push({
      id: v.id,
      sku: v.sku.trim(),
      label: v.label.trim(),
      ageBand: v.ageBand || null,
      mrp,
      price,
      barcode: v.barcode.trim() || null,
      isActive: v.isActive,
      sortOrder: i,
    })
  }
  const base = {
    name: form.name.trim(),
    description: form.description.trim(),
    gender: form.gender,
    isActive: form.isActive,
    collectionIds: form.collectionIds,
    variants,
  }
  if (form.category === NEW_CATEGORY) {
    if (form.newSubName.trim().length < 2) return 'Enter a name for the new subcategory.'
    if (!form.newSubParent) return 'Choose the main category for the new subcategory.'
    return { ...base, newSubcategory: { name: form.newSubName.trim(), parentId: Number(form.newSubParent) } }
  }
  if (!form.category) return 'Choose a category.'
  return { ...base, categoryId: Number(form.category) }
}

export function ProductEditPage() {
  const { id } = useParams()
  const productId = id ? Number(id) : undefined
  const product = useQuery({
    queryKey: productQueryKey(productId ?? 0),
    queryFn: () => fetchProduct(productId!),
    enabled: productId !== undefined,
  })

  if (productId !== undefined && !Number.isInteger(productId)) {
    return <Page title="Product" backTo="/products" backLabel="Products"><ErrorState message="This product does not exist." /></Page>
  }
  if (productId !== undefined && product.isPending) return <LoadingState label="Loading product…" />
  if (productId !== undefined && product.isError) {
    return (
      <Page title="Product" backTo="/products" backLabel="Products">
        <ErrorState onRetry={() => product.refetch()} />
      </Page>
    )
  }
  return <ProductForm key={product.data ? `${product.data.id}:${product.data.updatedAt}` : 'new'} product={product.data} />
}

function ProductForm({ product }: { product?: Product }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const formId = useId()
  const [initial] = useState(() => toForm(product))
  const [form, setForm] = useState(initial)
  const [formError, setFormError] = useState<string | null>(null)
  const categories = useQuery({ queryKey: categoriesQueryKey, queryFn: fetchCategories, staleTime: 60_000 })
  const collections = useQuery({ queryKey: collectionsQueryKey, queryFn: fetchCollections, staleTime: 60_000 })
  const canDelete = useCanDelete()
  const [deleteOpen, setDeleteOpen] = useState(false)

  const dirty = JSON.stringify(form) !== JSON.stringify(initial)
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }))
  const setVariant = (rowKey: string, changes: Partial<VariantRow>) =>
    setForm((f) => ({ ...f, variants: f.variants.map((v) => (v.rowKey === rowKey ? { ...v, ...changes } : v)) }))

  const save = useMutation({
    mutationFn: (input: ProductInput) => (product ? updateProduct(product.id, input) : createProduct(input)),
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: productsQueryKey })
      if (form.category === NEW_CATEGORY) queryClient.invalidateQueries({ queryKey: categoriesQueryKey })
      queryClient.setQueryData(productQueryKey(saved.id), saved)
      if (!product) navigate(`/products/${saved.id}`, { replace: true })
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
      title={product ? product.name : 'Add product'}
      backTo="/products"
      backLabel="Products"
      titleMeta={product && <Badge tone={product.isActive ? 'success' : 'neutral'}>{product.isActive ? 'Active' : 'Draft'}</Badge>}
      secondaryActions={product && canDelete && <DeleteButton size="md" name={product.name} onClick={() => setDeleteOpen(true)} />}
    >
      {product && (
        <ProductDeleteDialog
          product={deleteOpen ? { id: product.id, name: product.name } : null}
          onClose={() => setDeleteOpen(false)}
          onDone={(outcome) => {
            if (outcome === 'deleted') navigate('/products', { replace: true })
            void queryClient.invalidateQueries({ queryKey: productsQueryKey })
          }}
        />
      )}
      <form id={formId} onSubmit={onSubmit} noValidate className="pb-24">
        {error && <div className="mb-4"><Banner title="Could not save the product">{error}</Banner></div>}
        <PageLayout
          main={
            <div className="space-y-4">
              <Card title="Details">
                <label className="block text-sm font-medium">
                  Name
                  <input required className={fieldClass} value={form.name} onChange={(e) => set('name', e.target.value)} />
                </label>
                {product && <p className="mt-1 text-xs text-ink/60">URL: /products/{product.slug}</p>}
                <label className="mt-4 block text-sm font-medium">
                  Description
                  <textarea rows={6} className={fieldClass} value={form.description} onChange={(e) => set('description', e.target.value)} />
                </label>
              </Card>

              <Card
                title="Variants"
                flush
                actions={<Button variant="plain" onClick={() => set('variants', [...form.variants, blankVariant()])}>Add variant</Button>}
              >
                <VariantsTable
                  rows={form.variants}
                  onChange={setVariant}
                  onMove={(index, by) => {
                    const next = [...form.variants]
                    const [row] = next.splice(index, 1)
                    next.splice(index + by, 0, row)
                    set('variants', next)
                  }}
                  onRemove={(rowKey) => set('variants', form.variants.filter((v) => v.rowKey !== rowKey))}
                />
                <p className="border-t border-line px-4 py-3 text-xs text-ink/60">
                  New variants start with 0 stock. Change it from Website stock. Removed variants with sales or stock history are deactivated instead.
                </p>
              </Card>

              {product ? (
                <ImagesCard product={product} />
              ) : (
                <Card title="Images"><p className="text-sm text-ink/60">Save the product first, then add images.</p></Card>
              )}
            </div>
          }
          aside={
            <div className="space-y-4">
              <Card title="Status">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} />
                  Active (visible in the shop)
                </label>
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

                <label className="mt-4 block text-sm font-medium">
                  Gender
                  <select className={fieldClass} value={form.gender} onChange={(e) => set('gender', e.target.value as Gender)}>
                    {GENDERS.map((g) => (
                      <option key={g.value} value={g.value}>{g.label}</option>
                    ))}
                  </select>
                </label>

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

              {product && (
                <Card title="Pricing">
                  <p className="text-sm">
                    From <span className="font-medium">{formatPaise(product.price)}</span>
                    {product.mrp > product.price && <span className="ml-2 text-ink/50 line-through">{formatPaise(product.mrp)}</span>}
                  </p>
                  <p className="mt-1 text-xs text-ink/60">Set from the cheapest active variant on save.</p>
                </Card>
              )}
            </div>
          }
        />
      </form>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-night text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <p className="text-sm" aria-live="polite">{dirty ? 'Unsaved changes' : product ? 'No changes' : 'New product'}</p>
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
            <Button type="submit" form={formId} variant="primary" className="bg-white text-night hover:bg-white/90" loading={save.isPending} loadingLabel="Saving…" disabled={!dirty && Boolean(product)}>
              Save
            </Button>
          </div>
        </div>
      </div>
    </Page>
  )
}

function VariantsTable({
  rows,
  onChange,
  onMove,
  onRemove,
}: {
  rows: VariantRow[]
  onChange: (rowKey: string, changes: Partial<VariantRow>) => void
  onMove: (index: number, by: -1 | 1) => void
  onRemove: (rowKey: string) => void
}) {
  if (rows.length === 0) return <p className="px-4 py-6 text-sm text-ink/60">No variants. Add at least one before saving.</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[56rem] text-left text-sm">
        <caption className="sr-only">Variants</caption>
        <thead className="border-b border-line bg-mist/70 text-xs font-semibold text-ink/70">
          <tr>
            <th scope="col" className="px-3 py-2">SKU</th>
            <th scope="col" className="px-3 py-2">Label</th>
            <th scope="col" className="px-3 py-2">Age</th>
            <th scope="col" className="px-3 py-2">MRP (₹)</th>
            <th scope="col" className="px-3 py-2">Price (₹)</th>
            <th scope="col" className="px-3 py-2">Barcode</th>
            <th scope="col" className="px-3 py-2">Active</th>
            <th scope="col" className="px-3 py-2 text-right">Website stock</th>
            <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((v, i) => {
            const n = `Variant ${i + 1}`
            const text = (key: 'sku' | 'label' | 'mrp' | 'price' | 'barcode') => ({
              value: v[key],
              onChange: (e: ChangeEvent<HTMLInputElement>) => onChange(v.rowKey, { [key]: e.target.value }),
              className: cellInput,
            })
            return (
              <tr key={v.rowKey} className="border-b border-ink/5 last:border-0">
                <td className="px-3 py-2"><input aria-label={`${n} SKU`} {...text('sku')} /></td>
                <td className="px-3 py-2"><input aria-label={`${n} label`} placeholder="0–3 M" {...text('label')} /></td>
                <td className="px-3 py-2">
                  <select
                    aria-label={`${n} age band`}
                    className={cellInput}
                    value={v.ageBand}
                    onChange={(e) => onChange(v.rowKey, { ageBand: e.target.value as AgeBand | '' })}
                  >
                    <option value="">None</option>
                    {AGE_BANDS.map((a) => (
                      <option key={a.value} value={a.value}>{a.label}</option>
                    ))}
                  </select>
                </td>
                <td className="px-3 py-2"><input aria-label={`${n} MRP in rupees`} inputMode="decimal" {...text('mrp')} /></td>
                <td className="px-3 py-2"><input aria-label={`${n} price in rupees`} inputMode="decimal" {...text('price')} /></td>
                <td className="px-3 py-2"><input aria-label={`${n} barcode`} {...text('barcode')} /></td>
                <td className="px-3 py-2 text-center">
                  <input
                    type="checkbox"
                    aria-label={`${n} active`}
                    checked={v.isActive}
                    onChange={(e) => onChange(v.rowKey, { isActive: e.target.checked })}
                  />
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{v.stock}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  <Button variant="plain" aria-label={`Move ${n} up`} disabled={i === 0} onClick={() => onMove(i, -1)}>↑</Button>
                  <Button variant="plain" aria-label={`Move ${n} down`} disabled={i === rows.length - 1} onClick={() => onMove(i, 1)}>↓</Button>
                  <Button variant="plain" aria-label={`Remove ${n}`} onClick={() => onRemove(v.rowKey)}>Remove</Button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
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
