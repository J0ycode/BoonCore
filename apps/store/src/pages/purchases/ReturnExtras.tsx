import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Banner, Button, Dialog, Field, FieldGroup, Input, Select, Textarea } from '@boon/ui'
import { formatPaise, parseRupees } from '../../lib/format.ts'
import { fetchLocations, locationsQueryKey, type StockedVariant } from '../../lib/inventory.ts'
import {
  createReturn,
  fetchSuppliers,
  fetchVariantCost,
  purchasesQueryKey,
  RETURN_REASONS,
  returnsQueryKey,
  suppliersQueryKey,
  type ReturnExtraInput,
  type ReturnReason,
} from '../../lib/purchases.ts'
import { errorMessage, VariantPicker, variantName } from '../inventory/shared.tsx'

export const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)

/** A product being sent back that is not a bill line. Cost is typed in rupees. */
export type ExtraRow = { variant: StockedVariant; locationId: string; qty: string; cost: string; taxPct: string }

const parseRow = (r: ExtraRow): ReturnExtraInput | null => {
  const qty = Number(r.qty)
  const unitCost = parseRupees(r.cost)
  const taxPct = r.taxPct.trim() === '' ? 0 : Number(r.taxPct)
  const locationId = Number(r.locationId)
  if (!Number.isInteger(qty) || qty < 1 || unitCost === null || !Number.isFinite(taxPct) || taxPct < 0 || taxPct > 100 || !locationId) return null
  return { variantId: r.variant.id, locationId, qty, unitCost, taxPct }
}

/** Extra items for the API, or null when a row is incomplete. */
export function extraItems(rows: ExtraRow[]): ReturnExtraInput[] | null {
  const items = rows.map(parseRow)
  return items.every((i) => i !== null) ? (items as ReturnExtraInput[]) : null
}

const rowValue = (i: ReturnExtraInput) => {
  const subtotal = i.unitCost * i.qty
  return subtotal + Math.round((subtotal * i.taxPct) / 100)
}

/** Picker plus rows for products not on the bill: qty, unit cost (prefilled from the last purchase), tax % and location. */
export function ExtraProducts({ rows, onChange, defaultLocationId }: { rows: ExtraRow[]; onChange: (rows: ExtraRow[]) => void; defaultLocationId: number | null }) {
  const locations = useQuery({ queryKey: locationsQueryKey, queryFn: fetchLocations })
  const [adding, setAdding] = useState(false)
  const [lookupError, setLookupError] = useState(false)
  const fallbackLocation = defaultLocationId ?? locations.data?.[0]?.id ?? null

  const add = async (variant: StockedVariant) => {
    setAdding(true)
    setLookupError(false)
    let cost = ''
    let taxPct = ''
    try {
      const suggested = await fetchVariantCost(variant.id)
      if (suggested.unitCost !== null) cost = (suggested.unitCost / 100).toFixed(2)
      if (suggested.taxPct !== null) taxPct = String(suggested.taxPct)
    } catch {
      setLookupError(true)
    }
    setAdding(false)
    onChange([...rows, { variant, locationId: fallbackLocation ? String(fallbackLocation) : '', qty: '1', cost, taxPct }])
  }
  const update = (index: number, patch: Partial<ExtraRow>) => onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)))

  return (
    <fieldset className="grid gap-3 rounded-lg border border-line p-3">
      <legend className="px-1 text-sm font-medium">Products not on the bill</legend>
      <VariantPicker label="Find a product to return" onPick={(v) => void add(v)} exclude={rows.map((r) => r.variant.id)} />
      {adding && <p className="text-sm text-ink/60">Looking up the last cost…</p>}
      {lookupError && <p role="alert" className="text-sm text-critical">Could not look up the last cost. Enter it by hand.</p>}
      {locations.isError && <p role="alert" className="text-sm text-critical">Could not load locations. {errorMessage(locations.error)}</p>}
      {rows.map((r, index) => {
        const parsed = parseRow(r)
        return (
          <div key={r.variant.id} className="grid gap-2 border-t border-line pt-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span className="font-medium">{variantName(r.variant)} <span className="font-mono text-xs text-ink/60">{r.variant.sku}</span></span>
              <span>{parsed ? formatPaise(rowValue(parsed)) : '—'}</span>
              <Button type="button" variant="secondary" onClick={() => onChange(rows.filter((_, i) => i !== index))}>Remove</Button>
            </div>
            <FieldGroup columns={2}>
              <Field label="Qty">
                <Input type="number" inputMode="numeric" min={1} step={1} value={r.qty} onChange={(e) => update(index, { qty: e.target.value })} />
              </Field>
              <Field label="Unit cost before tax (₹)">
                <Input inputMode="decimal" value={r.cost} onChange={(e) => update(index, { cost: e.target.value })} />
              </Field>
              <Field label="Tax %">
                <Input type="number" inputMode="decimal" min={0} max={100} step="any" value={r.taxPct} onChange={(e) => update(index, { taxPct: e.target.value })} />
              </Field>
              <Field label="Take from">
                <Select value={r.locationId} onChange={(e) => update(index, { locationId: e.target.value })}>
                  <option value="">Pick a location</option>
                  {locations.data?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </Select>
              </Field>
            </FieldGroup>
          </div>
        )
      })}
    </fieldset>
  )
}

/** A return started from the returns list: pick a supplier, then products. No bill. */
export function NewReturnDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const suppliers = useQuery({ queryKey: suppliersQueryKey, queryFn: () => fetchSuppliers() })
  const [supplierId, setSupplierId] = useState('')
  const [rows, setRows] = useState<ExtraRow[]>([])
  const [reason, setReason] = useState<ReturnReason>('DAMAGED')
  const [note, setNote] = useState('')
  const [returnDate, setReturnDate] = useState(todayIst)

  const items = extraItems(rows)
  const problem = !supplierId
    ? 'Pick the supplier.'
    : rows.length === 0
      ? 'Add at least one product.'
      : !items
        ? 'Each product needs a quantity, a unit cost, a tax % between 0 and 100, and a location.'
        : !returnDate
          ? 'Pick the return date.'
          : null

  const save = useMutation({
    mutationFn: () => createReturn({ billId: null, supplierId: Number(supplierId), returnDate, reason, note: note.trim() || null, items: items ?? [] }),
    onSuccess: (ret) => {
      void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
      void queryClient.invalidateQueries({ queryKey: returnsQueryKey })
      navigate(`/purchase-bills/returns/${ret.id}`)
    },
  })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!problem) save.mutate()
  }

  return (
    <Dialog open title="New return to supplier" onClose={onClose} size="lg" dismissible={!save.isPending}>
      <form onSubmit={submit} className="grid gap-4">
        <p className="text-sm text-ink/80">For goods sent back without a bill. Stock comes off the location you pick for each product.</p>
        <Field label="Supplier">
          <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} disabled={suppliers.isPending}>
            <option value="">{suppliers.isPending ? 'Loading suppliers…' : 'Pick a supplier'}</option>
            {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        {suppliers.isError && <Banner tone="critical">{errorMessage(suppliers.error, 'Could not load suppliers.')}</Banner>}
        {suppliers.data?.length === 0 && <Banner tone="warning">No suppliers yet. Add one under purchase bills first.</Banner>}
        <ExtraProducts rows={rows} onChange={setRows} defaultLocationId={null} />
        <ReturnMeta reason={reason} setReason={setReason} returnDate={returnDate} setReturnDate={setReturnDate} note={note} setNote={setNote} />
        {(rows.length > 0 || supplierId) && problem && <Banner tone="warning">{problem}</Banner>}
        {save.isError && <Banner tone="critical">{errorMessage(save.error)}</Banner>}
        <div className="flex gap-2">
          <Button type="submit" disabled={!!problem || save.isPending}>{save.isPending ? 'Saving…' : 'Return items'}</Button>
          <Button type="button" variant="secondary" onClick={onClose} disabled={save.isPending}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Reason, date and note shared by both return dialogs. */
export function ReturnMeta(p: {
  reason: ReturnReason
  setReason: (r: ReturnReason) => void
  returnDate: string
  setReturnDate: (d: string) => void
  note: string
  setNote: (n: string) => void
}) {
  return (
    <>
      <FieldGroup columns={2}>
        <Field label="Reason">
          <Select value={p.reason} onChange={(e) => p.setReason(e.target.value as ReturnReason)}>
            {(Object.keys(RETURN_REASONS) as ReturnReason[]).map((r) => <option key={r} value={r}>{RETURN_REASONS[r]}</option>)}
          </Select>
        </Field>
        <Field label="Return date"><Input type="date" value={p.returnDate} max={todayIst()} onChange={(e) => p.setReturnDate(e.target.value)} /></Field>
      </FieldGroup>
      <Field label="Note" help="Optional. Printed on the debit note.">
        <Textarea value={p.note} onChange={(e) => p.setNote(e.target.value)} maxLength={500} rows={2} />
      </Field>
    </>
  )
}
