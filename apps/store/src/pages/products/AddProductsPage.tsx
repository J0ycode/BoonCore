import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import {
  Badge,
  Banner,
  Button,
  ButtonLink,
  CameraScanButton,
  Card,
  Checkbox,
  ErrorState,
  Field,
  FieldGroup,
  Input,
  LoadingState,
  Page,
  Select,
  breakpoints,
  useDebounced,
  useIsBelow,
} from '@boon/ui'
import {
  blankNewSize,
  blankReceipt,
  labelsLink,
  newProductReceive,
  receiveStock,
  restockReceive,
  restockRows,
  suggestSku,
  undoReceipt,
  type NewSizeRow,
  type ReceivedEntry,
  type ReceiveInput,
  type Receipt,
  type RestockRow,
} from '../../lib/addProducts.ts'
import { fetchMe, meQueryKey } from '../../lib/api.ts'
import { formatDate } from '../../lib/format.ts'
import { inventoryQueryKey, searchVariants } from '../../lib/inventory.ts'
import { blankVariant, NEW_CATEGORY, toForm, type FormState, type VariantRow } from '../../lib/productForm.ts'
import {
  AGE_BANDS,
  GENDERS,
  canSeeCost,
  categoriesQueryKey,
  fetchCategories,
  fetchProduct,
  productQueryKey,
  productsQueryKey,
  type AgeBand,
  type Gender,
  type Product,
} from '../../lib/products.ts'
import { billQueryKey, canManagePurchases, fetchBill, fetchBillPage, purchasesQueryKey, type BillListItem } from '../../lib/purchases.ts'
import { errorMessage, useLocations } from '../inventory/shared.tsx'
import { BillPreview } from '../purchases/BillParts.tsx'

const cell = 'w-full min-w-0 rounded border border-line-strong bg-surface px-2 py-1 text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-indigo'

const billTitle = (b: { id: number; billNumber: string | null; billDate: string | null; supplier: { name: string } | null }) =>
  `${b.supplier?.name ?? 'No supplier'} · ${b.billNumber ? `bill ${b.billNumber}` : `#${b.id}`}${b.billDate ? ` · ${formatDate(b.billDate)}` : ''}`

/** One entry in "Added just now". */
type Added = ReceivedEntry & { productName: string; locationName: string; undone: boolean }

/** What every entry form needs: who may see costs, and where the stock goes. */
type Target = { withCost: boolean; locationId: number; billId: number | null }
type Done = (entries: Added[], message: string) => void

/**
 * Add product: pick where the stock goes, optionally link a saved purchase bill (owner/developer), then create a
 * product or restock one. Stock goes in on save; "Added just now" can undo each size.
 * ?product=ID opens a restock of that product (Add stock on the product page).
 */
export function AddProductsPage() {
  const [params] = useSearchParams()
  const queryClient = useQueryClient()
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const locations = useLocations()
  const physical = (locations.data ?? []).filter((l) => l.active && l.type !== 'ONLINE')
  const [locationChoice, setLocationChoice] = useState('')
  const locationId = Number(locationChoice) || (physical.find((l) => l.code === 'MAIN') ?? physical[0])?.id || 0
  const [billId, setBillId] = useState<number | null>(null)
  const [added, setAdded] = useState<Added[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [formKey, setFormKey] = useState(0)
  const startProduct = Number(params.get('product')) || null
  const phone = useIsBelow(breakpoints.tablet)

  const canLink = me.data ? canManagePurchases(me.data) : false
  const withCost = canSeeCost(me.data?.role)
  const bill = useQuery({ queryKey: billQueryKey(billId ?? 0), queryFn: () => fetchBill(billId!), enabled: canLink && billId !== null })

  const undo = useMutation({
    mutationFn: (entry: Added) => undoReceipt(entry.movementId),
    onSuccess: (_res, entry) => {
      setAdded((list) => list.map((a) => (a.movementId === entry.movementId ? { ...a, undone: true } : a)))
      setNotice(`${entry.qty} × ${entry.productName} · ${entry.label} taken back out of ${entry.locationName}. The product stays in Products.`)
      void queryClient.invalidateQueries({ queryKey: productsQueryKey })
      void queryClient.invalidateQueries({ queryKey: inventoryQueryKey })
      if (billId) void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
    },
  })
  const onDone: Done = (entries, message) => {
    setAdded((list) => [...entries, ...list])
    setNotice(message)
    setFormKey((k) => k + 1)
    void queryClient.invalidateQueries({ queryKey: productsQueryKey })
    void queryClient.invalidateQueries({ queryKey: inventoryQueryKey })
    if (billId) void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
  }
  const live = added.filter((a) => !a.undone)

  if (me.isPending || locations.isPending) return <LoadingState label="Loading…" />
  if (me.isError || locations.isError) {
    return (
      <Page title="Add product" backTo="/products" backLabel="Products">
        <ErrorState message={errorMessage(me.error ?? locations.error)} onRetry={() => void locations.refetch()} />
      </Page>
    )
  }

  const form = (
    <EntryForm
      key={`${formKey}-${startProduct ?? 'new'}`}
      startProduct={formKey === 0 ? startProduct : null}
      target={{ withCost, locationId, billId: canLink ? billId : null }}
      locationName={physical.find((l) => l.id === locationId)?.name ?? ''}
      onDone={onDone}
    />
  )
  const preview =
    billId === null ? null : bill.isPending ? (
      <LoadingState label="Loading bill…" />
    ) : bill.isError ? (
      <ErrorState message={errorMessage(bill.error, 'Could not load this bill.')} onRetry={() => bill.refetch()} />
    ) : (
      <Card title={billTitle(bill.data)} actions={<Link className="text-sm font-medium text-indigo hover:underline" to={`/purchase-bills/${bill.data.id}`}>Open bill</Link>}>
        <BillPreview bill={bill.data} />
      </Card>
    )

  return (
    <Page title="Add product" subtitle="New products and restocks go into stock as soon as you add them." backTo="/products" backLabel="Products">
      <div className="grid gap-4">
        <Card>
          <FieldGroup>
            <Field label="Stock goes into" help="The store room or the shop the pieces are in.">
              <Select value={String(locationId || '')} onChange={(e) => setLocationChoice(e.target.value)}>
                {physical.length === 0 && <option value="">No active location</option>}
                {physical.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </Select>
            </Field>
            {canLink && <BillPicker billId={billId} onPick={setBillId} />}
          </FieldGroup>
        </Card>

        {notice && <Banner tone="success">{notice}</Banner>}
        {undo.isError && <Banner tone="critical" title="Could not undo">{errorMessage(undo.error)}</Banner>}

        {preview ? (
          <div className="grid gap-4 md:grid-cols-2 md:items-start">
            {phone ? (
              <details className="rounded-lg border border-line bg-surface">
                <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Show the bill</summary>
                <div className="p-2">{preview}</div>
              </details>
            ) : (
              <div className="md:sticky md:top-4">{preview}</div>
            )}
            {form}
          </div>
        ) : (
          form
        )}

        {added.length > 0 && (
          <Card
            title="Added just now"
            subtitle="Undo takes the pieces back out of stock, unless they were sold or moved."
            actions={live.length > 0 ? <ButtonLink size="sm" to={labelsLink(live)}>Print labels</ButtonLink> : undefined}
            flush
          >
            <ul className="divide-y divide-line">
              {added.map((a) => (
                <li key={a.movementId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                  <span>
                    <span className="font-medium">{a.productName}</span> · {a.label}
                    <span className="block text-xs text-ink/60">{a.qty} pcs into {a.locationName}</span>
                  </span>
                  {a.undone ? (
                    <Badge tone="neutral">Undone</Badge>
                  ) : (
                    <Button size="sm" variant="plain" onClick={() => undo.mutate(a)} loading={undo.isPending && undo.variables?.movementId === a.movementId} loadingLabel="Undoing…" disabled={undo.isPending}>
                      Undo
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </Page>
  )
}

/** Optional: links a saved purchase bill, searched by supplier or number, newest first. */
function BillPicker({ billId, onPick }: { billId: number | null; onPick: (id: number | null) => void }) {
  const [q, setQ] = useState('')
  const debounced = useDebounced(q.trim(), 250)
  const bills = useQuery({
    queryKey: [...purchasesQueryKey, 'link', debounced],
    queryFn: () => fetchBillPage(`?status=DRAFT,VERIFIED&sort=billDate&dir=desc&pageSize=20${debounced ? `&q=${encodeURIComponent(debounced)}` : ''}`),
  })
  const items: BillListItem[] = bills.data?.items ?? []
  return (
    <div className="grid gap-2">
      <Field label="Link a bill (optional)" help="Search by supplier or bill number. Stock is added without one too.">
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Supplier or bill number" autoComplete="off" />
      </Field>
      <Select aria-label="Bill to link" value={billId ? String(billId) : ''} onChange={(e) => onPick(Number(e.target.value) || null)}>
        <option value="">{bills.isPending ? 'Loading bills…' : 'No bill linked'}</option>
        {billId !== null && !items.some((b) => b.id === billId) && <option value={billId}>Bill #{billId}</option>}
        {items.map((b) => <option key={b.id} value={b.id}>{billTitle(b)}</option>)}
      </Select>
      {bills.isError && <p className="text-xs text-critical">Could not load bills. {errorMessage(bills.error)}</p>}
    </div>
  )
}

type Mode = 'new' | 'existing'

function EntryForm({ startProduct, target, locationName, onDone }: { startProduct: number | null; target: Target; locationName: string; onDone: Done }) {
  const [mode, setMode] = useState<Mode>(startProduct ? 'existing' : 'new')
  const tab = (m: Mode, label: string) => (
    <Button size="sm" variant={mode === m ? 'primary' : 'secondary'} aria-pressed={mode === m} onClick={() => setMode(m)}>
      {label}
    </Button>
  )
  const props = { target, locationName, onDone }
  return (
    <Card
      title="Product"
      subtitle="Photos and the website description are added in the website admin."
      actions={<span className="flex gap-1" role="group" aria-label="Product">{tab('new', 'New product')}{tab('existing', 'Existing product')}</span>}
    >
      {!target.locationId ? (
        <Banner tone="warning">Pick where the stock goes first.</Banner>
      ) : mode === 'new' ? (
        <NewProductForm {...props} />
      ) : (
        <ExistingProductForm {...props} startProduct={startProduct} />
      )}
    </Card>
  )
}

type FormProps = { target: Target; locationName: string; onDone: Done }

function useReceive({ target, locationName, onDone }: FormProps, productName: () => string) {
  return useMutation({
    mutationFn: (body: Omit<ReceiveInput, 'locationId' | 'billId'>) =>
      receiveStock({ ...body, locationId: target.locationId, ...(target.billId ? { billId: target.billId } : {}) } as ReceiveInput),
    onSuccess: (result) => {
      const name = productName()
      onDone(
        result.entries.map((e) => ({ ...e, productName: name, locationName: result.location.name, undone: false })),
        `${result.units} pieces of ${name} added to ${result.location.name || locationName}${result.created ? ' (new product)' : ''}.`,
      )
    },
  })
}

function SaveRow({ error, pending }: { error: string | null; pending: boolean }) {
  return (
    <>
      {error && <Banner tone="critical" title="Could not add the product">{error}</Banner>}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={pending} loadingLabel="Adding…">Add to stock</Button>
      </div>
    </>
  )
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <span aria-hidden="true" className="text-xs text-ink/60">{label}</span>
      {children}
    </div>
  )
}

function NewProductForm(props: FormProps) {
  const { withCost } = props.target
  const [form, setForm] = useState<FormState>(() => toForm())
  const [receipts, setReceipts] = useState<Record<string, Receipt>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const categories = useQuery({ queryKey: categoriesQueryKey, queryFn: fetchCategories, staleTime: 60_000 })
  const save = useReceive(props, () => form.name.trim())

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }))
  const setVariant = (rowKey: string, changes: Partial<VariantRow>) =>
    setForm((f) => ({ ...f, variants: f.variants.map((v) => (v.rowKey === rowKey ? { ...v, ...changes } : v)) }))
  const setReceipt = (rowKey: string, changes: Partial<Receipt>) =>
    setReceipts((r) => ({ ...r, [rowKey]: { ...(r[rowKey] ?? blankReceipt()), ...changes } }))

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const input = newProductReceive(form, receipts, withCost)
    if (typeof input === 'string') return setFormError(input)
    setFormError(null)
    save.mutate(input)
  }
  const error = formError ?? (save.error ? errorMessage(save.error) : null)

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      <Field label="Name">
        <Input value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={160} required />
      </Field>
      <FieldGroup>
        <Field label="Category">
          <Select value={form.category} onChange={(e) => set('category', e.target.value)}>
            <option value="">Choose a category</option>
            {categories.data?.map((root) => (
              <optgroup key={root.id} label={root.name}>
                <option value={root.id}>{root.name}</option>
                {root.children.map((c) => <option key={c.id} value={c.id}>{root.name} › {c.name}</option>)}
              </optgroup>
            ))}
            <option value={NEW_CATEGORY}>+ Create subcategory…</option>
          </Select>
        </Field>
        <Field label="Gender">
          <Select value={form.gender} onChange={(e) => set('gender', e.target.value as Gender)}>
            {GENDERS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
          </Select>
        </Field>
      </FieldGroup>
      {categories.isError && <p className="text-xs text-critical">Could not load categories.</p>}
      {form.category === NEW_CATEGORY && (
        <FieldGroup>
          <Field label="New subcategory name"><Input value={form.newSubName} onChange={(e) => set('newSubName', e.target.value)} maxLength={80} /></Field>
          <Field label="Under">
            <Select value={form.newSubParent} onChange={(e) => set('newSubParent', e.target.value)}>
              <option value="">Choose the main category</option>
              {categories.data?.map((root) => <option key={root.id} value={root.id}>{root.name}</option>)}
            </Select>
          </Field>
        </FieldGroup>
      )}

      <fieldset className="grid gap-2">
        <legend className="text-sm font-semibold">Sizes and what came in</legend>
        {form.variants.map((v, i) => {
          const r = receipts[v.rowKey] ?? blankReceipt()
          const n = `Size ${i + 1}`
          return (
            <div key={v.rowKey} className="grid gap-2 rounded-lg border border-line p-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Labelled label="Size label"><input aria-label={`${n} label`} className={cell} value={v.label} onChange={(e) => setVariant(v.rowKey, { label: e.target.value })} placeholder="0-3M" /></Labelled>
                <Labelled label="Age band">
                  <select aria-label={`${n} age band`} className={cell} value={v.ageBand} onChange={(e) => setVariant(v.rowKey, { ageBand: e.target.value as AgeBand | '' })}>
                    <option value="">—</option>
                    {AGE_BANDS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                  </select>
                </Labelled>
                <Labelled label="SKU">
                  <input aria-label={`${n} SKU`} className={cell} value={v.sku} onChange={(e) => setVariant(v.rowKey, { sku: e.target.value })} placeholder={suggestSku(form.name, v.label)} maxLength={64} />
                </Labelled>
                <Labelled label="Barcode">
                  <span className="flex gap-1">
                    <input aria-label={`${n} barcode`} className={cell} value={v.barcode} onChange={(e) => setVariant(v.rowKey, { barcode: e.target.value })} placeholder="Automatic" maxLength={48} />
                    <CameraScanButton onScan={(code) => setVariant(v.rowKey, { barcode: code.trim() })} />
                  </span>
                </Labelled>
                <Labelled label="MRP (₹)"><input aria-label={`${n} MRP`} inputMode="decimal" className={cell} value={v.mrp} onChange={(e) => setVariant(v.rowKey, { mrp: e.target.value })} /></Labelled>
                <Labelled label="Selling price (₹)"><input aria-label={`${n} selling price`} inputMode="decimal" className={cell} value={v.price} onChange={(e) => setVariant(v.rowKey, { price: e.target.value })} /></Labelled>
                <Labelled label="Qty received"><input aria-label={`${n} quantity received`} inputMode="numeric" className={cell} value={r.qty} onChange={(e) => setReceipt(v.rowKey, { qty: e.target.value })} /></Labelled>
                {withCost && (
                  <Labelled label="Unit cost (₹)"><input aria-label={`${n} unit cost`} inputMode="decimal" className={cell} value={r.cost} onChange={(e) => setReceipt(v.rowKey, { cost: e.target.value })} /></Labelled>
                )}
              </div>
              {form.variants.length > 1 && (
                <div className="flex justify-end">
                  <Button size="sm" variant="plain" onClick={() => set('variants', form.variants.filter((x) => x.rowKey !== v.rowKey))}>Remove {n.toLowerCase()}</Button>
                </div>
              )}
            </div>
          )
        })}
        <div><Button size="sm" variant="plain" icon="plus" onClick={() => set('variants', [...form.variants, blankVariant()])}>Add size</Button></div>
        <p className="text-xs text-ink/60">
          Empty SKU: the suggestion shown is used. Empty barcode: an in-store EAN-13 is made.{withCost ? ' The unit cost becomes the size’s purchase price.' : ''}
        </p>
      </fieldset>

      <FieldGroup>
        <Field label="Keep back for shops (pieces per size)" help="The website sells the rest of the stock.">
          <Input type="number" inputMode="numeric" min={0} step={1} disabled={form.reserveNotApplicable} value={form.reserveNotApplicable ? '0' : form.reserve} onChange={(e) => set('reserve', e.target.value)} />
        </Field>
        <div className="grid content-start gap-2 pt-6">
          <Checkbox label="Not applicable (sell full stock online)" checked={form.reserveNotApplicable} onChange={(e) => set('reserveNotApplicable', e.target.checked)} />
          <Checkbox label="Active" help="Untick to keep it off the till and the website." checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} />
        </div>
      </FieldGroup>
      <SaveRow error={error} pending={save.isPending} />
    </form>
  )
}

/** Search by name, SKU or barcode (typed or scanned); then the chosen product's sizes. */
function ExistingProductForm({ startProduct, ...props }: FormProps & { startProduct: number | null }) {
  const [productId, setProductId] = useState<number | null>(startProduct)
  const [q, setQ] = useState('')
  const typed = q.trim()
  const debounced = useDebounced(typed, 250)
  const [scanned, setScanned] = useState<string | null>(null)
  const submitted = scanned === typed ? typed : debounced
  const search = useQuery({ queryKey: ['store', 'variant-search', submitted], queryFn: () => searchVariants(submitted), enabled: submitted.length >= 2 && typed.length >= 2 })
  const showResults = typed.length >= 2 && submitted === typed
  const product = useQuery({ queryKey: productQueryKey(productId ?? 0), queryFn: () => fetchProduct(productId!), enabled: productId !== null })

  if (productId !== null) {
    return product.isPending ? (
      <LoadingState label="Loading product…" />
    ) : product.isError ? (
      <ErrorState message={errorMessage(product.error, 'Could not load this product.')} onRetry={() => product.refetch()} />
    ) : (
      <RestockForm key={product.data.id} {...props} product={product.data} onChangeProduct={() => setProductId(null)} />
    )
  }
  return (
    <div className="grid gap-3">
      <form
        role="search"
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          const top = showResults ? search.data?.[0] : undefined
          if (top) setProductId(top.product.id)
        }}
      >
        <label htmlFor="restock-search" className="sr-only">Search products</label>
        <Input id="restock-search" type="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a name, SKU or barcode" />
        <CameraScanButton
          onScan={(code) => {
            setQ(code)
            setScanned(code.trim())
          }}
        />
      </form>
      {typed.length < 2 && <p className="text-sm text-ink/60">Search for the product to restock.</p>}
      {typed.length >= 2 && (!showResults || search.isFetching) && <p className="text-sm text-ink/60" role="status">Searching…</p>}
      {showResults && search.isError && <Banner tone="critical">Could not search products.</Banner>}
      {showResults && search.data && search.data.length === 0 && <p className="text-sm text-ink/60">No products match “{submitted}”.</p>}
      {showResults && search.data && search.data.length > 0 && (
        <ul className="grid gap-1" aria-label="Search results">
          {search.data.map((v) => (
            <li key={v.id}>
              <button
                type="button"
                onClick={() => setProductId(v.product.id)}
                className="w-full rounded border border-line px-3 py-2 text-left text-sm hover:bg-mist focus-visible:outline-2 focus-visible:outline-indigo"
              >
                <span className="font-medium">{v.product.name}</span> · {v.label} <span className="text-ink/60">({v.sku})</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function RestockForm({ product, onChangeProduct, ...props }: FormProps & { product: Product; onChangeProduct: () => void }) {
  const { withCost } = props.target
  const [rows, setRows] = useState<RestockRow[]>(() => restockRows(product))
  const [added, setAdded] = useState<NewSizeRow[]>([])
  const [formError, setFormError] = useState<string | null>(null)
  const save = useReceive(props, () => product.name)
  const setRow = (variantId: number, changes: Partial<RestockRow>) => setRows((rs) => rs.map((r) => (r.variantId === variantId ? { ...r, ...changes } : r)))
  const setNew = (rowKey: string, changes: Partial<NewSizeRow>) => setAdded((rs) => rs.map((r) => (r.rowKey === rowKey ? { ...r, ...changes } : r)))

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const input = restockReceive(product, rows, added, withCost)
    if (typeof input === 'string') return setFormError(input)
    setFormError(null)
    save.mutate(input)
  }
  const error = formError ?? (save.error ? errorMessage(save.error) : null)

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm"><span className="font-medium">{product.name}</span> <span className="text-ink/60">· {product.category.name}</span></p>
        <Button size="sm" variant="plain" onClick={onChangeProduct}>Pick another product</Button>
      </div>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-semibold">What came in per size</legend>
        {rows.length === 0 && <p className="text-sm text-ink/60">This product has no active sizes. Add one below.</p>}
        {rows.map((r) => (
          <div key={r.variantId} className="grid gap-2 rounded-lg border border-line p-3">
            <p className="text-sm"><span className="font-medium">{r.label}</span> <span className="text-ink/60">({r.sku})</span></p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Labelled label="Qty received"><input aria-label={`${r.label} quantity received`} inputMode="numeric" className={cell} value={r.qty} onChange={(e) => setRow(r.variantId, { qty: e.target.value })} /></Labelled>
              {withCost && (
                <Labelled label="Unit cost (₹)"><input aria-label={`${r.label} unit cost`} inputMode="decimal" className={cell} value={r.cost} onChange={(e) => setRow(r.variantId, { cost: e.target.value })} /></Labelled>
              )}
              <Labelled label="MRP (₹)"><input aria-label={`${r.label} MRP`} inputMode="decimal" className={cell} value={r.mrp} onChange={(e) => setRow(r.variantId, { mrp: e.target.value })} /></Labelled>
              <Labelled label="Selling price (₹)"><input aria-label={`${r.label} selling price`} inputMode="decimal" className={cell} value={r.price} onChange={(e) => setRow(r.variantId, { price: e.target.value })} /></Labelled>
            </div>
            <div className="flex flex-wrap gap-4">
              <Checkbox label="Update MRP" checked={r.updateMrp} onChange={(e) => setRow(r.variantId, { updateMrp: e.target.checked })} />
              <Checkbox label="Update selling price" checked={r.updatePrice} onChange={(e) => setRow(r.variantId, { updatePrice: e.target.checked })} />
            </div>
          </div>
        ))}
        {added.map((n, i) => {
          const label = `New size ${i + 1}`
          return (
            <div key={n.rowKey} className="grid gap-2 rounded-lg border border-dashed border-line-strong p-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Labelled label="Size label"><input aria-label={`${label} label`} className={cell} value={n.label} onChange={(e) => setNew(n.rowKey, { label: e.target.value })} /></Labelled>
                <Labelled label="Age band">
                  <select aria-label={`${label} age band`} className={cell} value={n.ageBand} onChange={(e) => setNew(n.rowKey, { ageBand: e.target.value as AgeBand | '' })}>
                    <option value="">—</option>
                    {AGE_BANDS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                  </select>
                </Labelled>
                <Labelled label="SKU"><input aria-label={`${label} SKU`} className={cell} value={n.sku} onChange={(e) => setNew(n.rowKey, { sku: e.target.value })} placeholder={suggestSku(product.name, n.label)} maxLength={64} /></Labelled>
                <Labelled label="Barcode">
                  <span className="flex gap-1">
                    <input aria-label={`${label} barcode`} className={cell} value={n.barcode} onChange={(e) => setNew(n.rowKey, { barcode: e.target.value })} placeholder="Automatic" maxLength={48} />
                    <CameraScanButton onScan={(code) => setNew(n.rowKey, { barcode: code.trim() })} />
                  </span>
                </Labelled>
                <Labelled label="MRP (₹)"><input aria-label={`${label} MRP`} inputMode="decimal" className={cell} value={n.mrp} onChange={(e) => setNew(n.rowKey, { mrp: e.target.value })} /></Labelled>
                <Labelled label="Selling price (₹)"><input aria-label={`${label} selling price`} inputMode="decimal" className={cell} value={n.price} onChange={(e) => setNew(n.rowKey, { price: e.target.value })} /></Labelled>
                <Labelled label="Qty received"><input aria-label={`${label} quantity received`} inputMode="numeric" className={cell} value={n.qty} onChange={(e) => setNew(n.rowKey, { qty: e.target.value })} /></Labelled>
                {withCost && (
                  <Labelled label="Unit cost (₹)"><input aria-label={`${label} unit cost`} inputMode="decimal" className={cell} value={n.cost} onChange={(e) => setNew(n.rowKey, { cost: e.target.value })} /></Labelled>
                )}
              </div>
              <div className="flex justify-end">
                <Button size="sm" variant="plain" onClick={() => setAdded((rs) => rs.filter((x) => x.rowKey !== n.rowKey))}>Remove</Button>
              </div>
            </div>
          )
        })}
        <div><Button size="sm" variant="plain" icon="plus" onClick={() => setAdded((rs) => [...rs, blankNewSize()])}>Add a new size</Button></div>
        <p className="text-xs text-ink/60">
          Tick Update to change the size’s MRP or selling price to the one typed; otherwise they stay as they are.{withCost ? ' A unit cost becomes the size’s purchase price.' : ''}
        </p>
      </fieldset>
      <SaveRow error={error} pending={save.isPending} />
    </form>
  )
}
