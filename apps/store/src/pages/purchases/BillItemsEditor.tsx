import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Badge, Banner, Button, CameraScanButton, Checkbox, Dialog, Field, FieldGroup, Input, Select, breakpoints, useDebounced, useIsBelow } from '@boon/ui'
import { DiscountBadge } from '../../components/DiscountBadge.tsx'
import { formatPaise, parseRupees } from '../../lib/format.ts'
import { searchVariants } from '../../lib/inventory.ts'
import { categoriesQueryKey, createProduct, DEFAULT_RESERVE, fetchCategories, productsQueryKey } from '../../lib/products.ts'
import {
  isLowConfidence,
  lineAddsUp,
  newDraftItem,
  type CellField,
  type DraftItem,
  type ItemSuggestion,
} from '../../lib/purchases.ts'
import { errorMessage } from '../inventory/shared.tsx'

const lowClass = 'border-warning bg-warning-bg'
const cellInput = 'w-full min-w-0 rounded border border-line-strong bg-surface px-2 py-1 text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-indigo'
const rupees = (paise: number | null) => (paise === null ? '' : (paise / 100).toFixed(2).replace(/\.00$/, ''))

/** Rupee text box that commits paise on blur, so half-typed values ("12.") are never rejected mid-edit. */
function MoneyCell({ value, onChange, label, low }: { value: number | null; onChange: (v: number | null) => void; label: string; low?: boolean }) {
  const [text, setText] = useState(rupees(value))
  const bad = text.trim() !== '' && parseRupees(text) === null
  return (
    <input
      inputMode="decimal"
      aria-label={label}
      aria-invalid={bad || undefined}
      className={`${cellInput} w-24 text-right ${low ? lowClass : ''} ${bad ? 'border-critical' : ''}`}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const v = text.trim() === '' ? null : parseRupees(text)
        if (v !== null || text.trim() === '') onChange(v)
      }}
    />
  )
}

function NumberCell({ value, onChange, label, low, integer, max }: { value: number | null; onChange: (v: number | null) => void; label: string; low?: boolean; integer?: boolean; max?: number }) {
  return (
    <input
      type="number"
      inputMode={integer ? 'numeric' : 'decimal'}
      min={integer ? 1 : 0}
      max={max}
      step={integer ? 1 : 'any'}
      aria-label={label}
      className={`${cellInput} w-16 text-right ${low ? lowClass : ''}`}
      value={value ?? ''}
      onChange={(e) => {
        const n = e.target.value === '' ? null : Number(e.target.value)
        onChange(n === null || Number.isNaN(n) ? null : integer ? Math.round(n) : n)
      }}
    />
  )
}

type PickedVariant = { variantId: number; name: string; mrp: number; price: number }

/** SKU for a product created straight from a bill line: short, upper case and unique enough to never clash in practice. */
const autoSku = (line: number) => `PB-${Date.now().toString(36).toUpperCase()}-${line}`

/**
 * Finish a bill line on the row itself: take the best suggestion in one tap, or create the product from what the line
 * already says (name, MRP, selling price) with a category and an optional supplier barcode. "Match" stays for searching.
 */
function InlineProduct({
  item,
  suggestion,
  categoryId,
  disabled,
  onPicked,
  onMatch,
}: {
  item: DraftItem
  suggestion: ItemSuggestion | undefined
  categoryId: string
  disabled?: boolean
  onPicked: (p: PickedVariant) => void
  onMatch: () => void
}) {
  const queryClient = useQueryClient()
  const categories = useQuery({ queryKey: categoriesQueryKey, queryFn: fetchCategories, staleTime: 300_000 })
  const [category, setCategory] = useState('')
  const [barcode, setBarcode] = useState('')
  const chosen = category || categoryId
  const name = item.description.trim()
  const mrp = item.mrp
  const price = item.sellingPrice ?? item.mrp
  const create = useMutation({
    mutationFn: () =>
      createProduct({
        name,
        description: '',
        gender: 'UNISEX',
        isActive: true,
        websiteReserve: DEFAULT_RESERVE,
        categoryId: Number(chosen),
        variants: [{ sku: autoSku(item.line), label: 'Free size', ageBand: null, mrp: mrp ?? 0, price: price ?? 0, barcode: barcode.trim() || null, isActive: true, sortOrder: 0 }],
      }),
    onSuccess: (product) => {
      void queryClient.invalidateQueries({ queryKey: productsQueryKey })
      const v = product.variants[0]
      onPicked({ variantId: v.id, name: `${product.name} · ${v.label}`, mrp: v.mrp, price: v.price })
    },
  })
  const problem =
    name.length < 2 ? 'Type the item name first.'
      : !chosen ? 'Pick a category.'
        : mrp === null || price === null ? 'Enter MRP and selling price.'
          : price > mrp ? 'Selling price is above MRP.'
            : null
  return (
    <div className="grid min-w-56 gap-1.5">
      <Badge tone="warning">Not matched</Badge>
      {suggestion && (
        <Button size="sm" disabled={disabled} onClick={() => onPicked({ variantId: suggestion.variantId, name: `${suggestion.name} · ${suggestion.label}`, mrp: suggestion.mrp, price: suggestion.price })}>
          Use {suggestion.name} · {suggestion.label}
        </Button>
      )}
      <select aria-label={`Line ${item.line} category for new product`} className={cellInput} value={chosen} disabled={disabled} onChange={(e) => setCategory(e.target.value)}>
        <option value="">Category…</option>
        {categories.data?.map((c) => (
          <optgroup key={c.id} label={c.name}>
            <option value={c.id}>{c.name}</option>
            {c.children.map((sub) => <option key={sub.id} value={sub.id}>{c.name} › {sub.name}</option>)}
          </optgroup>
        ))}
      </select>
      <div className="flex gap-1">
        <input aria-label={`Line ${item.line} barcode for new product`} placeholder="Barcode (auto)" className={cellInput} value={barcode} disabled={disabled} onChange={(e) => setBarcode(e.target.value)} maxLength={64} />
        <CameraScanButton size="sm" label="Scan" onScan={(code) => setBarcode(code.trim())} />
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Button size="sm" variant="primary" disabled={disabled || Boolean(problem)} loading={create.isPending} loadingLabel="Creating…" onClick={() => create.mutate()}>
          Create product
        </Button>
        <Button size="sm" variant="plain" disabled={disabled} onClick={onMatch}>Search</Button>
      </div>
      {problem && <span className="text-xs text-ink/60">{problem}</span>}
      {create.isError && <span role="alert" className="text-xs text-critical">{errorMessage(create.error, 'Could not create the product.')}</span>}
    </div>
  )
}

/** New product from a bill line, through the store's own product master (/store-products): one size to start with. */
function NewProductForm({ item, onCreated }: { item: DraftItem; onCreated: (p: PickedVariant) => void }) {
  const queryClient = useQueryClient()
  const categories = useQuery({ queryKey: categoriesQueryKey, queryFn: fetchCategories, staleTime: 300_000 })
  const [name, setName] = useState(item.description)
  const [label, setLabel] = useState('Free size')
  const [sku, setSku] = useState('')
  const [barcode, setBarcode] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [mrp, setMrp] = useState(rupees(item.mrp))
  const [price, setPrice] = useState(rupees(item.sellingPrice ?? item.mrp))
  const create = useMutation({
    mutationFn: () =>
      createProduct({
        name: name.trim(),
        description: '',
        gender: 'UNISEX',
        isActive: true,
        // Same shop reserve a new product gets in the store's product editor.
        websiteReserve: DEFAULT_RESERVE,
        categoryId: Number(categoryId),
        variants: [
          { sku: sku.trim(), label: label.trim(), ageBand: null, mrp: parseRupees(mrp) ?? 0, price: parseRupees(price) ?? 0, barcode: barcode.trim() || null, isActive: true, sortOrder: 0 },
        ],
      }),
    onSuccess: (product) => {
      void queryClient.invalidateQueries({ queryKey: productsQueryKey })
      const v = product.variants[0]
      onCreated({ variantId: v.id, name: `${product.name} · ${v.label}`, mrp: v.mrp, price: v.price })
    },
  })
  const mrpP = parseRupees(mrp)
  const priceP = parseRupees(price)
  const problem =
    name.trim().length < 2 ? 'Enter the product name.'
      : !categoryId ? 'Pick a category.'
        : !sku.trim() ? 'Enter a SKU.'
          : !label.trim() ? 'Enter the size.'
            : mrpP === null || priceP === null ? 'Enter MRP and selling price.'
              : priceP > mrpP ? 'Selling price cannot be above MRP.'
                : null
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!problem) create.mutate()
  }
  return (
    <form onSubmit={onSubmit} className="grid gap-3 border-t border-line pt-4">
      <h3 className="text-sm font-semibold">Create a new product</h3>
      <Field label="Product name"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} /></Field>
      <Field label="Category">
        <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} disabled={!categories.data}>
          <option value="">{categories.isError ? 'Could not load categories' : 'Choose…'}</option>
          {categories.data?.map((c) => (
            <optgroup key={c.id} label={c.name}>
              <option value={c.id}>{c.name}</option>
              {c.children.map((s) => <option key={s.id} value={s.id}>{c.name} › {s.name}</option>)}
            </optgroup>
          ))}
        </Select>
      </Field>
      <FieldGroup>
        <Field label="Size / variant"><Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} /></Field>
        <Field label="SKU"><Input value={sku} onChange={(e) => setSku(e.target.value)} maxLength={64} /></Field>
        <Field label="MRP (₹)"><Input inputMode="decimal" value={mrp} onChange={(e) => setMrp(e.target.value)} /></Field>
        <Field label="Selling price (₹)"><Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
        <Field label="Barcode (optional)" help="Leave empty for an automatic barcode."><Input value={barcode} onChange={(e) => setBarcode(e.target.value)} maxLength={64} /></Field>
      </FieldGroup>
      <p aria-live="polite"><DiscountBadge mrp={parseRupees(mrp)} price={parseRupees(price)} /></p>
      <p className="text-xs text-ink/60">More sizes, photos and the website listing can be added later on the Products page.</p>
      {create.isError && <Banner tone="critical">{errorMessage(create.error, 'The product could not be created.')}</Banner>}
      <div>
        <Button type="submit" variant="primary" disabled={Boolean(problem)} loading={create.isPending} loadingLabel="Creating…">Create and use</Button>
        {problem && <span className="ml-3 text-xs text-ink/60">{problem}</span>}
      </div>
    </form>
  )
}

/** Picks the product a bill line adds stock to: suggestions from extraction, a search, or a new product. */
function MatchDialog({ item, suggestions, onPick, onClose }: { item: DraftItem; suggestions: ItemSuggestion[]; onPick: (p: PickedVariant) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  // Results follow the box as you type; a scan searches at once.
  const typed = q.trim()
  const debounced = useDebounced(typed, 250)
  const [scanned, setScanned] = useState<string | null>(null)
  const submitted = scanned === typed ? typed : debounced
  const [creating, setCreating] = useState(false)
  const search = useQuery({ queryKey: ['store', 'variant-search', submitted], queryFn: () => searchVariants(submitted), enabled: submitted.length >= 2 && typed.length >= 2 })
  const showResults = typed.length >= 2 && submitted === typed
  const via: Record<ItemSuggestion['via'], string> = { code: 'SKU/barcode on bill', supplier: 'Used before for this supplier', name: 'Similar name' }
  return (
    <Dialog open title={`Match line ${item.line}`} onClose={onClose} size="lg" dismissible={false}>
      <div className="grid gap-4">
        <p className="text-sm text-ink/70">On the bill: <span className="font-medium text-ink">{item.description || '—'}</span></p>
        {suggestions.length > 0 && (
          <section aria-label="Suggestions" className="grid gap-1">
            <h3 className="text-sm font-semibold">Suggestions</h3>
            {suggestions.map((s) => (
              <button
                key={s.variantId}
                type="button"
                onClick={() => onPick({ variantId: s.variantId, name: `${s.name} · ${s.label}`, mrp: s.mrp, price: s.price })}
                className="flex items-center justify-between gap-3 rounded border border-line px-3 py-2 text-left text-sm hover:bg-mist focus-visible:outline-2 focus-visible:outline-indigo"
              >
                <span>
                  <span className="font-medium">{s.name}</span> · {s.label} <span className="text-ink/60">({s.sku})</span>
                  <span className="block text-xs text-ink/60">{via[s.via]}{s.via === 'name' ? ` · ${Math.round(s.score * 100)}% alike` : ''}</span>
                </span>
                <span className="text-xs tabular-nums text-ink/70">MRP {formatPaise(s.mrp)}</span>
              </button>
            ))}
          </section>
        )}
        <form
          role="search"
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            // Enter takes the top match once the list is up to date.
            const top = showResults ? search.data?.[0] : undefined
            if (top) onPick({ variantId: top.id, name: `${top.product.name} · ${top.label}`, mrp: item.mrp ?? 0, price: item.sellingPrice ?? 0 })
          }}
        >
          <label htmlFor="variant-search" className="sr-only">Search products</label>
          <Input id="variant-search" type="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a name, SKU or barcode" />
          <CameraScanButton
            onScan={(code) => {
              setQ(code)
              setScanned(code.trim())
            }}
          />
        </form>
        {typed.length >= 2 && (!showResults || search.isFetching) && <p className="text-sm text-ink/60">Searching…</p>}
        {showResults && search.isError && <Banner tone="critical">Could not search products.</Banner>}
        {showResults && search.data && search.data.length === 0 && <p className="text-sm text-ink/60">No products match “{submitted}”.</p>}
        {showResults && search.data && search.data.length > 0 && (
          <ul className="grid gap-1" aria-label="Search results">
            {search.data.map((v) => (
              <li key={v.id}>
                <button
                  type="button"
                  // Search results carry no prices; the line keeps what was read from the bill.
                  onClick={() => onPick({ variantId: v.id, name: `${v.product.name} · ${v.label}`, mrp: item.mrp ?? 0, price: item.sellingPrice ?? 0 })}
                  className="w-full rounded border border-line px-3 py-2 text-left text-sm hover:bg-mist focus-visible:outline-2 focus-visible:outline-indigo"
                >
                  <span className="font-medium">{v.product.name}</span> · {v.label} <span className="text-ink/60">({v.sku})</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {creating ? (
          <NewProductForm item={item} onCreated={onPick} />
        ) : (
          <div><Button variant="plain" icon="plus" onClick={() => setCreating(true)}>Not in the list? Create a new product</Button></div>
        )}
      </div>
    </Dialog>
  )
}

/** The editable items table of a draft. Low-confidence cells are highlighted; rows can be added and removed. */
export function BillItemsEditor({
  items,
  onChange,
  suggestions,
  disabled,
}: {
  items: DraftItem[]
  onChange: (items: DraftItem[]) => void
  suggestions: Record<string, ItemSuggestion[]>
  disabled?: boolean
}) {
  const [matching, setMatching] = useState<string | null>(null)
  const [newCategory, setNewCategory] = useState('')
  const categories = useQuery({ queryKey: categoriesQueryKey, queryFn: fetchCategories, staleTime: 300_000 })
  const pick = (item: DraftItem, p: PickedVariant) =>
    set(item.key, { variantId: p.variantId, variantName: p.name, mrp: item.mrp ?? (p.mrp || null), sellingPrice: item.sellingPrice ?? (p.price || null) })
  const set = (key: string, patch: Partial<DraftItem>) => onChange(items.map((i) => (i.key === key ? { ...i, ...patch, cellConfidence: confirm(i, patch) } : i)))
  const low = (i: DraftItem, f: CellField) => isLowConfidence(i, f)
  const target = items.find((i) => i.key === matching)
  // Phones get one stacked card per line; the 12-column grid only fits on wider screens.
  const phone = useIsBelow(breakpoints.cards)
  const cells = (i: DraftItem) => ({
    description: (
      <>
        <input aria-label={`Line ${i.line} item`} className={`${cellInput} w-full min-w-48 ${low(i, 'description') ? lowClass : ''}`} value={i.description} disabled={disabled} onChange={(e) => set(i.key, { description: e.target.value })} maxLength={300} />
        {lineAddsUp(i) === false && <span className="mt-1 block text-xs text-warning">Qty × cost does not match the amount</span>}
      </>
    ),
    hsn: <input aria-label={`Line ${i.line} HSN`} className={`${cellInput} w-20 ${low(i, 'hsn') ? lowClass : ''}`} value={i.hsn ?? ''} disabled={disabled} onChange={(e) => set(i.key, { hsn: e.target.value || null })} maxLength={12} />,
    qty: <NumberCell label={`Line ${i.line} quantity`} integer value={i.qty} low={low(i, 'qty')} onChange={(v) => set(i.key, { qty: v ?? 1 })} />,
    cost: <MoneyCell key={`c${i.unitCost}`} label={`Line ${i.line} cost`} value={i.unitCost} low={low(i, 'rate')} onChange={(v) => set(i.key, { unitCost: v })} />,
    disc: <NumberCell label={`Line ${i.line} discount percent`} value={i.discountPct} max={100} low={low(i, 'discountPct')} onChange={(v) => set(i.key, { discountPct: v })} />,
    tax: <NumberCell label={`Line ${i.line} tax percent`} value={i.taxPct} max={100} low={low(i, 'taxPct')} onChange={(v) => set(i.key, { taxPct: v })} />,
    amount: <MoneyCell key={`a${i.amount}`} label={`Line ${i.line} amount`} value={i.amount} low={low(i, 'amount')} onChange={(v) => set(i.key, { amount: v })} />,
    mrp: (
      <>
        <MoneyCell key={`m${i.mrp}`} label={`Line ${i.line} MRP`} value={i.mrp} low={low(i, 'mrp')} onChange={(v) => set(i.key, { mrp: v })} />
        <Checkbox className="mt-1 text-xs" label="Update" checked={i.updateMrp} disabled={disabled || !i.variantId} onChange={(e) => set(i.key, { updateMrp: e.target.checked })} />
      </>
    ),
    sell: (
      <>
        <MoneyCell key={`s${i.sellingPrice}`} label={`Line ${i.line} selling price`} value={i.sellingPrice} onChange={(v) => set(i.key, { sellingPrice: v })} />
        <Checkbox className="mt-1 text-xs" label="Update" checked={i.updatePrice} disabled={disabled || !i.variantId} onChange={(e) => set(i.key, { updatePrice: e.target.checked })} />
        <div className="mt-1" aria-live="polite"><DiscountBadge mrp={i.mrp} price={i.sellingPrice} /></div>
      </>
    ),
    product: (
      <>
        {i.variantId ? (
          <>
            <span className="block max-w-48 text-sm">{i.variantName ?? `Variant #${i.variantId}`}</span>
            <Button size="sm" variant="plain" disabled={disabled} onClick={() => setMatching(i.key)}>Change</Button>
          </>
        ) : (
          <InlineProduct
            item={i}
            suggestion={suggestions[String(i.line)]?.[0]}
            categoryId={newCategory}
            disabled={disabled}
            onPicked={(p) => pick(i, p)}
            onMatch={() => setMatching(i.key)}
          />
        )}
      </>
    ),
    remove: (
      <Button size="sm" variant="plain" icon="trash" disabled={disabled} onClick={() => onChange(items.filter((x) => x.key !== i.key))}>
        <span className="sr-only">Remove line {i.line}</span>
      </Button>
    ),
  })

  return (
    <div className="grid gap-3">
      {items.some((i) => !i.variantId) && (
        <label className="flex max-w-md flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">Category for new products</span>
          <select className={`${cellInput} w-auto flex-1`} value={newCategory} disabled={disabled} onChange={(e) => setNewCategory(e.target.value)}>
            <option value="">Pick per line</option>
            {categories.data?.map((c) => (
              <optgroup key={c.id} label={c.name}>
                <option value={c.id}>{c.name}</option>
                {c.children.map((sub) => <option key={sub.id} value={sub.id}>{c.name} › {sub.name}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
      )}
      {phone ? (
        <ol aria-label="Bill items" className="grid gap-3">
          {items.map((i) => {
            const c = cells(i)
            const cell = (label: string, node: ReactNode) => (
              <div className="min-w-0">
                <span aria-hidden="true" className="mb-1 block text-xs font-medium text-ink/60">{label}</span>
                {node}
              </div>
            )
            return (
              <li key={i.key} className="rounded-lg border border-line bg-surface p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">Line {i.line}</span>
                  {c.remove}
                </div>
                <div className="grid gap-3">
                  {cell('Item on bill', c.description)}
                  <div className="grid grid-cols-2 gap-3 [&_input]:w-full">
                    {cell('Qty', c.qty)}
                    {cell('HSN', c.hsn)}
                    {cell('Cost ₹', c.cost)}
                    {cell('Amount ₹', c.amount)}
                    {cell('Disc %', c.disc)}
                    {cell('Tax %', c.tax)}
                    {cell('MRP ₹', c.mrp)}
                    {cell('Sell ₹', c.sell)}
                  </div>
                  {cell('Product', c.product)}
                </div>
              </li>
            )
          })}
        </ol>
      ) : (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[64rem] text-left text-sm">
          <caption className="sr-only">Bill items</caption>
          <thead className="border-b border-line bg-mist/70 text-xs font-semibold text-ink/70">
            <tr>
              <th scope="col" className="px-2 py-2">#</th>
              <th scope="col" className="px-2 py-2">Item on bill</th>
              <th scope="col" className="px-2 py-2">HSN</th>
              <th scope="col" className="px-2 py-2 text-right">Qty</th>
              <th scope="col" className="px-2 py-2 text-right">Cost ₹</th>
              <th scope="col" className="px-2 py-2 text-right">Disc %</th>
              <th scope="col" className="px-2 py-2 text-right">Tax %</th>
              <th scope="col" className="px-2 py-2 text-right">Amount ₹</th>
              <th scope="col" className="px-2 py-2 text-right">MRP ₹</th>
              <th scope="col" className="px-2 py-2 text-right">Sell ₹</th>
              <th scope="col" className="px-2 py-2">Product</th>
              <th scope="col" className="px-2 py-2"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => {
              const c = cells(i)
              return (
                <tr key={i.key} className="border-b border-ink/5 align-top last:border-0">
                  <td className="px-2 py-2 text-ink/60 tabular-nums">{i.line}</td>
                  <td className="px-2 py-2">{c.description}</td>
                  <td className="px-2 py-2">{c.hsn}</td>
                  <td className="px-2 py-2">{c.qty}</td>
                  <td className="px-2 py-2">{c.cost}</td>
                  <td className="px-2 py-2">{c.disc}</td>
                  <td className="px-2 py-2">{c.tax}</td>
                  <td className="px-2 py-2">{c.amount}</td>
                  <td className="px-2 py-2">{c.mrp}</td>
                  <td className="px-2 py-2">{c.sell}</td>
                  <td className="px-2 py-2">{c.product}</td>
                  <td className="px-2 py-2">{c.remove}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      )}
      <div>
        <Button icon="plus" disabled={disabled} onClick={() => onChange([...items, newDraftItem(items)])}>Add row</Button>
      </div>
      {target && (
        <MatchDialog
          item={target}
          suggestions={suggestions[String(target.line)] ?? []}
          onClose={() => setMatching(null)}
          onPick={(p) => {
            pick(target, p)
            setMatching(null)
          }}
        />
      )}
    </div>
  )
}

/** Editing a cell confirms it: its low-confidence highlight goes away. */
function confirm(item: DraftItem, patch: Partial<DraftItem>): DraftItem['cellConfidence'] {
  if (!item.cellConfidence) return item.cellConfidence
  const map: Partial<Record<keyof DraftItem, CellField>> = { description: 'description', hsn: 'hsn', qty: 'qty', unitCost: 'rate', mrp: 'mrp', discountPct: 'discountPct', taxPct: 'taxPct', amount: 'amount' }
  const next = { ...item.cellConfidence }
  for (const k of Object.keys(patch) as (keyof DraftItem)[]) {
    const f = map[k]
    if (f) delete next[f]
  }
  return next
}
