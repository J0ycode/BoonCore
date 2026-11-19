import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import {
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
  lineFigures,
  newProductReceive,
  restockReceive,
  restockRows,
  type NewSizeRow,
  type Receipt,
  type RestockRow,
} from '../../lib/addProducts.ts'
import { formatDate, formatPaise } from '../../lib/format.ts'
import { inventoryQueryKey, searchVariants } from '../../lib/inventory.ts'
import { blankVariant, NEW_CATEGORY, toForm, type FormState, type VariantRow } from '../../lib/productForm.ts'
import { AGE_BANDS, GENDERS, categoriesQueryKey, fetchCategories, fetchProduct, productQueryKey, productsQueryKey, type AgeBand, type Gender, type Product } from '../../lib/products.ts'
import {
  billQueryKey,
  canAddFrom,
  fetchBill,
  fetchBillPage,
  isReading,
  purchasesQueryKey,
  receiveOnBill,
  suggestSku,
  undoReceived,
  type Bill,
  type BillItem,
  type ItemSuggestion,
} from '../../lib/purchases.ts'
import { errorMessage } from '../inventory/shared.tsx'
import { BillPreview, ProductLines } from '../purchases/BillParts.tsx'

const cell = 'w-full min-w-0 rounded border border-line-strong bg-surface px-2 py-1 text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-indigo'
const openBillsKey = [...purchasesQueryKey, 'open-for-products'] as const

/** What a click on a read line hands to the form. */
type Prefill = { item: BillItem; suggestion: ItemSuggestion | null }

/** The supplier's own product for this line, when the match is trusted (same rule as the bill reader's auto-pick). */
const trustedSuggestion = (bill: Bill, line: number): ItemSuggestion | null => {
  const top = bill.extracted?.itemSuggestions[String(line)]?.[0]
  return top && (top.via !== 'name' || top.score >= 0.55) ? top : null
}

const billTitle = (b: { id: number; billNumber: string | null; supplier: { name: string } | null }) =>
  `${b.supplier?.name ?? 'Supplier not picked'} · ${b.billNumber ? `bill ${b.billNumber}` : `#${b.id}`}`

export function AddProductsPage() {
  const [params, setParams] = useSearchParams()
  const billId = Number(params.get('bill')) || 0
  const openBills = useQuery({
    queryKey: openBillsKey,
    queryFn: () => fetchBillPage('?status=DRAFT&pageSize=100&sort=createdAt&dir=desc'),
  })
  const bill = useQuery({
    queryKey: billQueryKey(billId),
    queryFn: () => fetchBill(billId),
    enabled: billId > 0,
    refetchInterval: (q) => (q.state.data && isReading(q.state.data.extractStatus) ? 2000 : false),
  })
  const choices = openBills.data?.items.filter(canAddFrom) ?? []
  const b = bill.data

  return (
    <Page
      title="Add products from a bill"
      subtitle="Pick an open bill, then add each product. Stock goes in as soon as you add it."
      backTo={billId ? `/purchase-bills/${billId}` : '/purchase-bills'}
      backLabel={billId ? 'Bill' : 'Purchase bills'}
    >
      <div className="grid gap-4">
        <Card>
          <Field
            label="Bill"
            help={
              openBills.isSuccess && choices.length === 0
                ? 'No open bill is ready. Save a bill with where the stock goes on Purchase bills first.'
                : 'Open bills that say where the stock goes.'
            }
          >
            <Select
              value={billId ? String(billId) : ''}
              onChange={(e) => setParams(e.target.value ? { bill: e.target.value } : {}, { replace: true })}
              disabled={openBills.isPending}
            >
              <option value="">{openBills.isPending ? 'Loading bills…' : 'Choose a bill…'}</option>
              {billId > 0 && b && !choices.some((c) => c.id === billId) && <option value={billId}>{billTitle(b)}</option>}
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {billTitle(c)}{c.billDate ? ` · ${formatDate(c.billDate)}` : ''} · into {c.location?.name}
                </option>
              ))}
            </Select>
          </Field>
          {openBills.isError && <p className="mt-2 text-sm text-critical">Could not load the open bills. {errorMessage(openBills.error)}</p>}
        </Card>

        {!billId ? null : bill.isPending ? (
          <LoadingState label="Loading bill…" />
        ) : bill.isError || !b ? (
          <ErrorState message={errorMessage(bill.error, 'Could not load this bill.')} onRetry={() => bill.refetch()} />
        ) : b.status !== 'DRAFT' ? (
          <Banner tone="info" title={b.status === 'VERIFIED' ? 'This bill is closed' : 'This bill was discarded'}>
            Products can only be added to an open bill. <Link className="font-medium underline" to={`/purchase-bills/${b.id}`}>Open the bill</Link>
          </Banner>
        ) : isReading(b.extractStatus) ? (
          <Banner tone="info" title="Still reading the bill">This takes a few seconds for a PDF and up to a minute for a photo.</Banner>
        ) : !b.location ? (
          <Banner tone="warning" title="Where does the stock go?">
            Pick the store room or shop on the <Link className="font-medium underline" to={`/purchase-bills/${b.id}`}>bill</Link> first.
          </Banner>
        ) : (
          <Workspace key={b.id} bill={b} />
        )}
      </div>
    </Page>
  )
}

/** Bill on the left (a collapsible panel on phones), the product form and what was added on the right. */
function Workspace({ bill }: { bill: Bill }) {
  const queryClient = useQueryClient()
  const phone = useIsBelow(breakpoints.tablet)
  const [prefill, setPrefill] = useState<Prefill | null>(null)
  const [formKey, setFormKey] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const [undoingId, setUndoingId] = useState<number | undefined>()

  const onSaved = (next: Bill) => {
    queryClient.setQueryData(billQueryKey(bill.id), next)
    void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
    void queryClient.invalidateQueries({ queryKey: productsQueryKey })
    void queryClient.invalidateQueries({ queryKey: inventoryQueryKey })
  }
  const undo = useMutation({
    mutationFn: (item: BillItem) => undoReceived(bill.id, item.id),
    onMutate: (item) => setUndoingId(item.id),
    onSettled: () => setUndoingId(undefined),
    onSuccess: ({ bill: next }, item) => {
      onSaved(next)
      setNotice(`${item.qty} × ${item.variant ? `${item.variant.product.name} · ${item.variant.label}` : 'item'} taken back out of stock. The product stays in Products.`)
    },
  })

  const readLines = bill.items.filter((i) => !i.received)
  const left = (
    <div className="grid gap-4">
      <Card title={billTitle(bill)} subtitle={`${bill.billDate ? `${formatDate(bill.billDate)} · ` : ''}into ${bill.location?.name}`}>
        <BillPreview bill={bill} />
      </Card>
      <Card title="Lines read from the bill" subtitle="Pick one to fill in the form." flush>
        {readLines.length === 0 ? (
          <p className="p-4 text-sm text-ink/60">{bill.items.length ? 'Every line read from this bill has been added.' : 'No lines were read from this bill. Type each product in.'}</p>
        ) : (
          <ul className="divide-y divide-line">
            {readLines.map((i) => {
              const picked = prefill?.item.id === i.id
              return (
                <li key={i.id}>
                  <button
                    type="button"
                    aria-pressed={picked}
                    onClick={() => {
                      setPrefill({ item: i, suggestion: trustedSuggestion(bill, i.line) })
                      setFormKey((k) => k + 1)
                      setNotice(null)
                    }}
                    className={`w-full px-4 py-2 text-left text-sm hover:bg-mist focus-visible:outline-2 focus-visible:outline-indigo ${picked ? 'bg-indigo/10' : ''}`}
                  >
                    <span className="font-medium">{i.description}</span>
                    <span className="block text-xs tabular-nums text-ink/60">
                      Line {i.line} · {i.qty} pcs{i.unitCost !== null ? ` × ${formatPaise(i.unitCost)}` : ''}{i.mrp !== null ? ` · MRP ${formatPaise(i.mrp)}` : ''}
                      {i.variantId ? ' · matched earlier, added on closing' : ''}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
    </div>
  )

  return (
    <div className="grid gap-4 md:grid-cols-2 md:items-start">
      {phone ? (
        <details className="rounded-lg border border-line bg-surface">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Show the bill and its lines</summary>
          <div className="p-2">{left}</div>
        </details>
      ) : (
        <div className="md:sticky md:top-4">{left}</div>
      )}
      <div className="grid gap-4">
        {notice && <Banner tone="success">{notice}</Banner>}
        <EntryForm
          key={formKey}
          bill={bill}
          prefill={prefill}
          onDone={(next, message) => {
            onSaved(next)
            setPrefill(null)
            setFormKey((k) => k + 1)
            setNotice(message)
          }}
        />
        <Card
          title="Added from this bill"
          subtitle="Undo takes the pieces back out of stock while the bill is open."
          actions={<ButtonLink size="sm" to={`/labels?bill=${bill.id}`}>Print labels for this bill</ButtonLink>}
          flush
        >
          {undo.isError && <div className="px-4 pt-3"><Banner tone="critical">{errorMessage(undo.error)}</Banner></div>}
          <ProductLines bill={bill} onUndo={(item) => undo.mutate(item)} undoingId={undoingId} />
          <div className="border-t border-line px-4 py-3">
            <ButtonLink size="sm" variant="primary" to={`/purchase-bills/${bill.id}`}>Done: review and close the bill</ButtonLink>
          </div>
        </Card>
      </div>
    </div>
  )
}

type Mode = 'new' | 'existing'

function EntryForm({ bill, prefill, onDone }: { bill: Bill; prefill: Prefill | null; onDone: (bill: Bill, message: string) => void }) {
  const [mode, setMode] = useState<Mode>(prefill?.suggestion ? 'existing' : 'new')
  const tab = (m: Mode, label: string) => (
    <Button size="sm" variant={mode === m ? 'primary' : 'secondary'} aria-pressed={mode === m} onClick={() => setMode(m)}>
      {label}
    </Button>
  )
  return (
    <Card
      title="Product"
      subtitle={prefill ? `From line ${prefill.item.line}: ${prefill.item.description}` : 'Photos and the website description are added in the website admin.'}
      actions={<span className="flex gap-1" role="group" aria-label="Product">{tab('new', 'New product')}{tab('existing', 'Existing product')}</span>}
    >
      {mode === 'new' ? <NewProductForm bill={bill} prefill={prefill} onDone={onDone} /> : <ExistingProductForm bill={bill} prefill={prefill} onDone={onDone} />}
    </Card>
  )
}

function useReceive(bill: Bill, onDone: (bill: Bill, message: string) => void, what: () => string) {
  return useMutation({
    mutationFn: (input: Parameters<typeof receiveOnBill>[1]) => receiveOnBill(bill.id, input),
    onSuccess: ({ result, bill: next }) => onDone(next, `${result.units} pieces of ${what()} added to stock${result.created ? ' (new product)' : ''}.`),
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

function NewProductForm({ bill, prefill, onDone }: { bill: Bill; prefill: Prefill | null; onDone: (bill: Bill, message: string) => void }) {
  const [form, setForm] = useState<FormState>(() => {
    const start = toForm()
    if (!prefill) return start
    const f = lineFigures(prefill.item)
    return { ...start, name: prefill.item.description, variants: start.variants.map((v) => ({ ...v, mrp: f.mrp, price: f.price || f.mrp, cost: f.cost })) }
  })
  const [receipts, setReceipts] = useState<Record<string, Receipt>>(() =>
    prefill ? { [form.variants[0].rowKey]: { ...lineFigures(prefill.item), billLine: prefill.item.line } } : {},
  )
  const [formError, setFormError] = useState<string | null>(null)
  const categories = useQuery({ queryKey: categoriesQueryKey, queryFn: fetchCategories, staleTime: 60_000 })
  const save = useReceive(bill, onDone, () => form.name.trim())

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }))
  const setVariant = (rowKey: string, changes: Partial<VariantRow>) =>
    setForm((f) => ({ ...f, variants: f.variants.map((v) => (v.rowKey === rowKey ? { ...v, ...changes } : v)) }))
  const setReceipt = (rowKey: string, changes: Partial<Receipt>) =>
    setReceipts((r) => ({ ...r, [rowKey]: { ...(r[rowKey] ?? blankReceipt()), ...changes } }))

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const input = newProductReceive(form, receipts)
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
                <Labelled label="Unit cost (₹)"><input aria-label={`${n} unit cost`} inputMode="decimal" className={cell} value={r.cost} onChange={(e) => setReceipt(v.rowKey, { cost: e.target.value })} /></Labelled>
                <Labelled label="Purchase cost (₹)">
                  <input aria-label={`${n} purchase cost`} inputMode="decimal" className={cell} value={v.cost} onChange={(e) => setVariant(v.rowKey, { cost: e.target.value })} placeholder={r.cost || 'Unit cost'} />
                </Labelled>
              </div>
              <div className="flex items-center justify-between text-xs text-ink/60">
                <span>{r.billLine ? `From line ${r.billLine} of the bill` : ''}</span>
                {form.variants.length > 1 && (
                  <Button size="sm" variant="plain" onClick={() => set('variants', form.variants.filter((x) => x.rowKey !== v.rowKey))}>Remove {n.toLowerCase()}</Button>
                )}
              </div>
            </div>
          )
        })}
        <div><Button size="sm" variant="plain" icon="plus" onClick={() => set('variants', [...form.variants, blankVariant()])}>Add size</Button></div>
        <p className="text-xs text-ink/60">Empty SKU: the suggestion shown is used. Empty barcode: an in-store EAN-13 is made. Empty purchase cost: the unit cost is used.</p>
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

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <span aria-hidden="true" className="text-xs text-ink/60">{label}</span>
      {children}
    </div>
  )
}

/** Search by name, SKU or barcode (typed or scanned); then the chosen product's sizes. */
function ExistingProductForm({ bill, prefill, onDone }: { bill: Bill; prefill: Prefill | null; onDone: (bill: Bill, message: string) => void }) {
  const [productId, setProductId] = useState<number | null>(prefill?.suggestion?.productId ?? null)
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
      <RestockForm
        key={product.data.id}
        bill={bill}
        product={product.data}
        prefill={prefill}
        onDone={onDone}
        onChangeProduct={() => setProductId(null)}
      />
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
      {typed.length < 2 && <p className="text-sm text-ink/60">Search for the product this bill restocks.</p>}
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

function RestockForm({
  bill,
  product,
  prefill,
  onDone,
  onChangeProduct,
}: {
  bill: Bill
  product: Product
  prefill: Prefill | null
  onDone: (bill: Bill, message: string) => void
  onChangeProduct: () => void
}) {
  const [rows, setRows] = useState<RestockRow[]>(() => {
    const start = restockRows(product)
    const target = prefill?.suggestion?.productId === product.id ? prefill.suggestion.variantId : null
    if (!prefill || target === null) return start
    const f = lineFigures(prefill.item)
    return start.map((r) => (r.variantId === target ? { ...r, qty: f.qty, cost: f.cost, mrp: f.mrp || r.mrp, price: f.price || r.price, billLine: prefill.item.line } : r))
  })
  // A read line not tied to a size yet goes on the first size the person fills in.
  const pendingLine = prefill && !rows.some((r) => r.billLine === prefill.item.line) ? prefill.item.line : null
  const [added, setAdded] = useState<NewSizeRow[]>([])
  const [formError, setFormError] = useState<string | null>(null)
  const save = useReceive(bill, onDone, () => product.name)
  const setRow = (variantId: number, changes: Partial<RestockRow>) => setRows((rs) => rs.map((r) => (r.variantId === variantId ? { ...r, ...changes } : r)))
  const setNew = (rowKey: string, changes: Partial<NewSizeRow>) => setAdded((rs) => rs.map((r) => (r.rowKey === rowKey ? { ...r, ...changes } : r)))
  const putLineOn = (variantId: number) => {
    if (!prefill || pendingLine === null) return
    const f = lineFigures(prefill.item)
    setRow(variantId, { qty: f.qty, cost: f.cost, billLine: pendingLine })
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const input = restockReceive(product, rows, added)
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
      {pendingLine !== null && <Banner tone="info">Line {pendingLine} of the bill: pick the size it is for.</Banner>}
      <fieldset className="grid gap-2">
        <legend className="text-sm font-semibold">What came in per size</legend>
        {rows.length === 0 && <p className="text-sm text-ink/60">This product has no active sizes. Add one below.</p>}
        {rows.map((r) => (
          <div key={r.variantId} className="grid gap-2 rounded-lg border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span><span className="font-medium">{r.label}</span> <span className="text-ink/60">({r.sku})</span></span>
              {pendingLine !== null && <Button size="sm" variant="secondary" onClick={() => putLineOn(r.variantId)}>Use line {pendingLine} here</Button>}
              {r.billLine && <span className="text-xs text-ink/60">From line {r.billLine} of the bill</span>}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Labelled label="Qty received"><input aria-label={`${r.label} quantity received`} inputMode="numeric" className={cell} value={r.qty} onChange={(e) => setRow(r.variantId, { qty: e.target.value })} /></Labelled>
              <Labelled label="Unit cost (₹)"><input aria-label={`${r.label} unit cost`} inputMode="decimal" className={cell} value={r.cost} onChange={(e) => setRow(r.variantId, { cost: e.target.value })} /></Labelled>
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
                <Labelled label="Unit cost (₹)"><input aria-label={`${label} unit cost`} inputMode="decimal" className={cell} value={n.cost} onChange={(e) => setNew(n.rowKey, { cost: e.target.value })} /></Labelled>
              </div>
              <div className="flex justify-between gap-2">
                {pendingLine !== null ? (
                  <Button size="sm" variant="secondary" onClick={() => prefill && setNew(n.rowKey, { ...lineFigures(prefill.item), billLine: pendingLine })}>Use line {pendingLine} here</Button>
                ) : (
                  <span className="text-xs text-ink/60">{n.billLine ? `From line ${n.billLine} of the bill` : ''}</span>
                )}
                <Button size="sm" variant="plain" onClick={() => setAdded((rs) => rs.filter((x) => x.rowKey !== n.rowKey))}>Remove</Button>
              </div>
            </div>
          )
        })}
        <div><Button size="sm" variant="plain" icon="plus" onClick={() => setAdded((rs) => [...rs, blankNewSize()])}>Add a new size</Button></div>
        <p className="text-xs text-ink/60">Tick Update to change the size’s MRP or selling price to the one typed; otherwise they are kept and only recorded on the bill.</p>
      </fieldset>
      <SaveRow error={error} pending={save.isPending} />
    </form>
  )
}
