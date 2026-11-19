import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router'
import { Badge, Banner, Button, ButtonLink, CameraScanButton, Card, controlClass, ErrorState, LoadingState, Page, PageLayout, SaveBar, breakpoints, useIsBelow } from '@boon/ui'
import { DiscountBadge } from '../../components/DiscountBadge.tsx'
import { LabelPreview } from '../../components/LabelPreview.tsx'
import { fetchMe, meQueryKey } from '../../lib/api.ts'
import { formatDate, formatPaise, parseRupees } from '../../lib/format.ts'
import { inventoryQueryKey } from '../../lib/inventory.ts'
import { fetchLabelLayout, labelLayoutQueryKey, regenerateBarcode, type LabelLayout } from '../../lib/labels.ts'
import {
  AGE_BANDS,
  GENDERS,
  canSeeCost,
  categoriesQueryKey,
  createProduct,
  fetchCategories,
  fetchProduct,
  productQueryKey,
  productsQueryKey,
  updateProduct,
  DEFAULT_RESERVE,
  WEBSITE_STATUS_LABEL,
  type AgeBand,
  type Gender,
  type Product,
  type ProductInput,
} from '../../lib/products.ts'
import { ProductDeleteDialog, useCanDelete } from '../../components/StoreDeleteDialogs.tsx'
import { SendToWebsiteDialog } from './SendToWebsiteDialog.tsx'
import { StockAddedCard } from './StockAddedCard.tsx'

const fieldClass = `${controlClass} mt-1 w-full py-2`
const cellInput = 'w-full rounded-md border border-line-strong bg-surface px-2 py-1 text-sm'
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
  /** Purchase price in rupees (owner/developer only). */
  cost: string
  isActive: boolean
  stock: number
}

type FormState = {
  name: string
  description: string
  gender: Gender
  isActive: boolean
  reserve: string
  reserveNotApplicable: boolean
  category: string
  newSubName: string
  newSubParent: string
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
  cost: '',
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
      reserve: String(DEFAULT_RESERVE),
      reserveNotApplicable: false,
      category: '',
      newSubName: '',
      newSubParent: '',
      variants: [blankVariant()],
    }
  }
  return {
    name: product.name,
    description: product.description,
    gender: product.gender,
    isActive: product.isActive,
    reserve: String(product.websiteReserve || DEFAULT_RESERVE),
    reserveNotApplicable: product.websiteReserve === 0,
    category: String(product.categoryId),
    newSubName: '',
    newSubParent: '',
    variants: product.variants.map((v) => ({
      rowKey: `v${v.id}`,
      id: v.id,
      sku: v.sku,
      label: v.label,
      ageBand: v.ageBand ?? '',
      mrp: rupees(v.mrp),
      price: rupees(v.price),
      barcode: v.barcode ?? '',
      cost: v.costPrice != null ? rupees(v.costPrice) : '',
      isActive: v.isActive,
      stock: v.inventory.filter((l) => l.location.code !== 'WEB').reduce((sum, l) => sum + l.quantity, 0),
    })),
  }
}

/** Builds the API body, or returns the first problem a person can fix in the form. */
/** `withCost`: owner/developer, who see and may change purchase prices; others never send them. */
function toInput(form: FormState, withCost: boolean): ProductInput | string {
  if (form.name.trim().length < 2) return 'Enter a product name.'
  if (form.variants.length === 0) return 'Add at least one size.'
  const reserve = form.reserveNotApplicable ? 0 : Number(form.reserve)
  if (!Number.isInteger(reserve) || reserve < 0 || reserve > 10_000) return 'Keep back for shops: enter a whole number of pieces.'
  const variants = []
  for (const [i, v] of form.variants.entries()) {
    const mrp = parseRupees(v.mrp)
    const price = parseRupees(v.price)
    const row = `Size ${i + 1}`
    if (!v.sku.trim() || !v.label.trim()) return `${row}: enter a SKU and a size label.`
    if (mrp === null || price === null) return `${row}: enter MRP and price in rupees, e.g. 799 or 799.50.`
    if (price > mrp) return `${row}: price cannot be above MRP.`
    const cost = v.cost.trim() ? parseRupees(v.cost) : null
    if (withCost && v.cost.trim() && cost === null) return `${row}: enter the purchase price in rupees, or leave it empty.`
    variants.push({
      ...(withCost ? { costPrice: cost } : {}),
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
    websiteReserve: reserve,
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
  const [initial, setInitial] = useState(() => toForm(product))
  const [form, setForm] = useState(initial)
  const [formError, setFormError] = useState<string | null>(null)
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const withCost = canSeeCost(me.data?.role)
  const stockedSince = product?.variants.map((v) => v.stockedSince).filter((d): d is string => Boolean(d)).sort()[0]
  const categories = useQuery({ queryKey: categoriesQueryKey, queryFn: fetchCategories, staleTime: 60_000 })
  const [sending, setSending] = useState(false)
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
      queryClient.invalidateQueries({ queryKey: inventoryQueryKey })
      if (form.category === NEW_CATEGORY) queryClient.invalidateQueries({ queryKey: categoriesQueryKey })
      queryClient.setQueryData(productQueryKey(saved.id), saved)
      if (!product) navigate(`/products/${saved.id}`, { replace: true })
    },
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const input = toInput(form, withCost)
    if (typeof input === 'string') {
      setFormError(input)
      return
    }
    setFormError(null)
    save.mutate(input)
  }

  // A new barcode is saved straight away, so it goes into both the form and its saved copy (not an unsaved change).
  const regenerate = useMutation({
    mutationFn: (variantId: number) => regenerateBarcode(variantId),
    onSuccess: ({ variantId, barcode }) => {
      const patch = (f: FormState) => ({ ...f, variants: f.variants.map((v) => (v.id === variantId ? { ...v, barcode } : v)) })
      setInitial(patch)
      setForm(patch)
      queryClient.invalidateQueries({ queryKey: productsQueryKey })
    },
  })
  const labelLayout = useQuery({ queryKey: labelLayoutQueryKey, queryFn: fetchLabelLayout, staleTime: 60_000 })

  const error = formError ?? (save.error ? save.error.message : null)

  return (
    <Page
      title={product ? product.name : 'Add product'}
      backTo="/products"
      backLabel="Products"
      titleMeta={
        product && (
          <>
            <Badge tone={product.isActive ? 'success' : 'neutral'}>{product.isActive ? 'Active' : 'Archived'}</Badge>
            <Badge tone={product.websiteStatus === 'LIVE' ? 'success' : 'neutral'}>{WEBSITE_STATUS_LABEL[product.websiteStatus]}</Badge>
            {product.supplier && <Badge tone="neutral">Supplier: {product.supplier.name}</Badge>}
            {stockedSince && <Badge tone="neutral">In stock since {formatDate(stockedSince)}</Badge>}
          </>
        )
      }
      actions={
        product
          ? [
              { label: 'Print labels', icon: 'receipt', to: `/labels?variants=${product.variants.map((v) => v.id).join(',')}` },
              ...(product.isActive ? [{ label: 'Send to website', icon: 'next' as const, disabled: dirty, onSelect: () => setSending(true) }] : []),
              ...(canDelete ? [{ label: 'Delete product', icon: 'trash' as const, critical: true, onSelect: () => setDeleteOpen(true) }] : []),
            ]
          : []
      }
    >
      {product && (
        <ProductDeleteDialog
          product={deleteOpen ? { id: product.id, name: product.name } : null}
          onClose={() => setDeleteOpen(false)}
          onDone={(outcome) => {
            setDeleteOpen(false)
            queryClient.invalidateQueries({ queryKey: productsQueryKey })
            queryClient.invalidateQueries({ queryKey: inventoryQueryKey })
            if (outcome === 'deleted') navigate('/products', { replace: true })
            else queryClient.invalidateQueries({ queryKey: productQueryKey(product.id) })
          }}
        />
      )}
      {product && (
        <SendToWebsiteDialog
          open={sending}
          products={[{ id: product.id, name: product.name, websiteStatus: product.websiteStatus, websiteQty: product.variants.reduce((sum, v) => sum + (v.isActive ? v.stock : 0), 0) }]}
          onClose={() => setSending(false)}
        />
      )}
      <form id={formId} onSubmit={onSubmit} noValidate>
        {error && <div className="mb-4"><Banner title="Could not save the product">{error}</Banner></div>}
        <PageLayout
          main={
            <div className="space-y-4">
              <Card title="Details">
                <label className="block text-sm font-medium">
                  Name
                  <input required className={fieldClass} value={form.name} onChange={(e) => set('name', e.target.value)} />
                </label>
                <label className="mt-4 block text-sm font-medium">
                  Description <span className="font-normal text-ink/60">(optional; the website team can add it)</span>
                  <textarea rows={4} className={fieldClass} value={form.description} onChange={(e) => set('description', e.target.value)} />
                </label>
              </Card>

              <Card
                title="Sizes"
                flush
                actions={<Button variant="plain" onClick={() => set('variants', [...form.variants, blankVariant()])}>Add size</Button>}
              >
                {regenerate.isError && <div className="px-4 pt-3"><Banner title="Could not change the barcode">{regenerate.error.message}</Banner></div>}
                <VariantsTable
                  withCost={withCost}
                  rows={form.variants}
                  onChange={setVariant}
                  regenerating={regenerate.isPending ? regenerate.variables : undefined}
                  onRegenerate={(row) => {
                    if (row.id !== undefined && window.confirm(`Give ${row.label || 'this size'} a new barcode? Labels already printed with the old one will stop scanning.`)) regenerate.mutate(row.id)
                  }}
                  onMove={(index, by) => {
                    const next = [...form.variants]
                    const [row] = next.splice(index, 1)
                    next.splice(index + by, 0, row)
                    set('variants', next)
                  }}
                  onRemove={(rowKey) => set('variants', form.variants.filter((v) => v.rowKey !== rowKey))}
                />
                <p className="border-t border-line px-4 py-3 text-xs text-ink/60">
                  New sizes start with 0 stock. Receive or adjust stock from Stock. Removed sizes with sales or stock history are deactivated instead.
                  Leave the barcode empty to get an automatic one on save; type a supplier barcode to keep theirs.
                </p>
              </Card>

              <Card title="Labels" subtitle="How each size's label prints with the current label setup">
                {labelLayout.isPending ? (
                  <p className="text-sm text-ink/60">Loading the label setup…</p>
                ) : labelLayout.isError ? (
                  <ErrorState message={labelLayout.error.message} onRetry={() => void labelLayout.refetch()} />
                ) : (
                  <LabelPreviews rows={form.variants} name={form.name} layout={labelLayout.data.layout} />
                )}
              </Card>
            </div>
          }
          aside={
            <div className="space-y-4">
              {product && <StockAddedCard product={product} />}
              <Card title="Status">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} />
                  Active (untick to archive)
                </label>
                <p className="mt-1 text-xs text-ink/60">Archived products leave the till and the website.</p>
              </Card>

              <Card title="Website stock">
                <label className="block text-sm font-medium">
                  Keep back for shops (pieces per size)
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    disabled={form.reserveNotApplicable}
                    className={fieldClass}
                    value={form.reserveNotApplicable ? '0' : form.reserve}
                    onChange={(e) => set('reserve', e.target.value)}
                  />
                </label>
                <label className="mt-2 flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={form.reserveNotApplicable} onChange={(e) => set('reserveNotApplicable', e.target.checked)} />
                  Not applicable (sell full stock online)
                </label>
                <p className="mt-1 text-xs text-ink/60">
                  The website sells the stock at the store room and every shop, minus this many pieces of each size.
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

                <label className="mt-4 block text-sm font-medium">
                  Gender
                  <select className={fieldClass} value={form.gender} onChange={(e) => set('gender', e.target.value as Gender)}>
                    {GENDERS.map((g) => (
                      <option key={g.value} value={g.value}>{g.label}</option>
                    ))}
                  </select>
                </label>

              </Card>

              {product && (
                <Card title="Pricing">
                  <p className="text-sm">
                    From <span className="font-medium">{formatPaise(product.price)}</span>
                    {product.mrp > product.price && <span className="ml-2 text-ink/50 line-through">{formatPaise(product.mrp)}</span>}
                  </p>
                  <p className="mt-1 text-xs text-ink/60">Set from the cheapest active size on save.</p>
                </Card>
              )}
            </div>
          }
        />
      </form>

      {/* Sticks above the phone tab bar (the shell sets --shell-bottom), so Save stays in reach on a long form. */}
      <SaveBar message={<span aria-live="polite">{dirty ? 'Unsaved changes' : product ? 'No changes' : 'New product'}</span>}>
        <Button
          disabled={!dirty || save.isPending}
          onClick={() => {
            setForm(initial)
            setFormError(null)
          }}
        >
          Discard
        </Button>
        <Button type="submit" form={formId} variant="primary" loading={save.isPending} loadingLabel="Saving…" disabled={!dirty && Boolean(product)}>
          Save
        </Button>
      </SaveBar>
    </Page>
  )
}

function LabelPreviews({ rows, name, layout }: { rows: VariantRow[]; name: string; layout: LabelLayout }) {
  if (rows.length === 0) return <p className="text-sm text-ink/60">Add a size to see its label.</p>
  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {rows.map((v, i) => (
        <li key={v.rowKey} className="space-y-2">
          <LabelPreview
            layout={layout}
            scale={2}
            title={`Label preview for ${v.label || `size ${i + 1}`}`}
            item={{ variantId: v.id ?? 0, productId: 0, productName: name.trim() || 'Product name', label: v.label.trim(), sku: v.sku, mrp: parseRupees(v.mrp) ?? 0, barcode: v.barcode.trim() || null, stock: v.stock }}
          />
          {v.id !== undefined ? (
            <ButtonLink size="sm" to={`/labels?variants=${v.id}`}>Print labels for this size</ButtonLink>
          ) : (
            <p className="text-xs text-ink/60">Save to get the barcode and print labels.</p>
          )}
        </li>
      ))}
    </ul>
  )
}

function VariantsTable({
  rows,
  onChange,
  onMove,
  onRemove,
  onRegenerate,
  regenerating,
  withCost,
}: {
  withCost: boolean
  rows: VariantRow[]
  onChange: (rowKey: string, changes: Partial<VariantRow>) => void
  onRegenerate: (row: VariantRow) => void
  regenerating?: number
  onMove: (index: number, by: -1 | 1) => void
  onRemove: (rowKey: string) => void
}) {
  const phone = useIsBelow(breakpoints.cards)
  if (rows.length === 0) return <p className="px-4 py-6 text-sm text-ink/60">No sizes. Add at least one before saving.</p>
  const fields = (v: VariantRow, i: number) => {
    const n = `Size ${i + 1}`
    const text = (key: 'sku' | 'label' | 'mrp' | 'price' | 'barcode' | 'cost') => ({
      value: v[key],
      onChange: (e: ChangeEvent<HTMLInputElement>) => onChange(v.rowKey, { [key]: e.target.value }),
      className: cellInput,
    })
    return {
      n,
      sku: <input aria-label={`${n} SKU`} {...text('sku')} />,
      label: <input aria-label={`${n} label`} placeholder="0–3 M" {...text('label')} />,
      age: (
        <select aria-label={`${n} age band`} className={cellInput} value={v.ageBand} onChange={(e) => onChange(v.rowKey, { ageBand: e.target.value as AgeBand | '' })}>
          <option value="">None</option>
          {AGE_BANDS.map((a) => (
            <option key={a.value} value={a.value}>{a.label}</option>
          ))}
        </select>
      ),
      mrp: <input aria-label={`${n} MRP in rupees`} inputMode="decimal" {...text('mrp')} />,
      price: <input aria-label={`${n} price in rupees`} inputMode="decimal" {...text('price')} />,
      cost: <input aria-label={`${n} purchase price in rupees`} inputMode="decimal" placeholder="—" {...text('cost')} />,
      discount: <DiscountBadge mrp={parseRupees(v.mrp)} price={parseRupees(v.price)} />,
      barcode: (
        <>
          <input aria-label={`${n} barcode`} placeholder="Automatic or scan" {...text('barcode')} />
          {/* Supplier barcode already on the pack: scan it with the camera and keep it as ours. A USB scanner types into the box above. */}
          <CameraScanButton size="sm" className="mt-1" label="Scan barcode" onScan={(code) => onChange(v.rowKey, { barcode: code.trim() })} />
          {v.id !== undefined && (
            <Button variant="plain" size="sm" className="mt-1" loading={regenerating === v.id} loadingLabel="Changing…" onClick={() => onRegenerate(v)}>
              New barcode
            </Button>
          )}
        </>
      ),
      active: <input type="checkbox" aria-label={`${n} active`} checked={v.isActive} onChange={(e) => onChange(v.rowKey, { isActive: e.target.checked })} className="size-5" />,
      actions: (
        <>
          <Button variant="plain" aria-label={`Move ${n} up`} disabled={i === 0} onClick={() => onMove(i, -1)}>↑</Button>
          <Button variant="plain" aria-label={`Move ${n} down`} disabled={i === rows.length - 1} onClick={() => onMove(i, 1)}>↓</Button>
          <Button variant="plain" aria-label={`Remove ${n}`} onClick={() => onRemove(v.rowKey)}>Remove</Button>
        </>
      ),
    }
  }
  if (phone) {
    // Phones: one stacked card per size instead of a 10-column grid.
    const cell = (label: string, node: ReactNode) => (
      <div className="min-w-0 [&_input:not([type=checkbox])]:w-full [&_select]:w-full">
        <span aria-hidden="true" className="mb-1 block text-xs font-medium text-ink/60">{label}</span>
        {node}
      </div>
    )
    return (
      <ol aria-label="Sizes" className="divide-y divide-line">
        {rows.map((v, i) => {
          const f = fields(v, i)
          return (
            <li key={v.rowKey} className="grid gap-3 px-4 py-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{f.n} · {v.stock} in stock</span>
                <label className="flex min-h-11 items-center gap-2 text-sm">{f.active}<span aria-hidden="true">Active</span></label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {cell('SKU', f.sku)}
                {cell('Size', f.label)}
                {cell('MRP (₹)', f.mrp)}
                {cell('Price (₹)', f.price)}
                {withCost && cell('Purchase price (₹)', f.cost)}
                {cell('Age', f.age)}
                {cell('Discount', <span aria-live="polite">{f.discount}</span>)}
              </div>
              {cell('Barcode', f.barcode)}
              <div className="flex flex-wrap justify-end gap-1">{f.actions}</div>
            </li>
          )
        })}
      </ol>
    )
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[64rem] text-left text-sm">
        <caption className="sr-only">Sizes</caption>
        <thead className="border-b border-line bg-mist/70 text-xs font-semibold text-ink/70">
          <tr>
            <th scope="col" className="px-3 py-2">SKU</th>
            <th scope="col" className="px-3 py-2">Size</th>
            <th scope="col" className="px-3 py-2">Age</th>
            <th scope="col" className="px-3 py-2">MRP (₹)</th>
            <th scope="col" className="px-3 py-2">Price (₹)</th>
            {withCost && <th scope="col" className="px-3 py-2">Cost (₹)</th>}
            <th scope="col" className="px-3 py-2">Discount</th>
            <th scope="col" className="px-3 py-2">Barcode</th>
            <th scope="col" className="px-3 py-2">Active</th>
            <th scope="col" className="px-3 py-2 text-right">Total stock</th>
            <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((v, i) => {
            const f = fields(v, i)
            return (
              <tr key={v.rowKey} className="border-b border-ink/5 last:border-0">
                <td className="px-3 py-2">{f.sku}</td>
                <td className="px-3 py-2">{f.label}</td>
                <td className="px-3 py-2">{f.age}</td>
                <td className="px-3 py-2">{f.mrp}</td>
                <td className="px-3 py-2">{f.price}</td>
                {withCost && <td className="px-3 py-2">{f.cost}</td>}
                <td className="px-3 py-2" aria-live="polite">{f.discount}</td>
                <td className="px-3 py-2">{f.barcode}</td>
                <td className="px-3 py-2 text-center">{f.active}</td>
                <td className="px-3 py-2 text-right tabular-nums">{v.stock}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right">{f.actions}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
