import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from './Button.tsx'
import { Card } from './Card.tsx'
import { Field, Input, Select, Textarea } from './Form.tsx'
import { Page } from './Page.tsx'
import { Banner, EmptyState, ErrorState, LoadingState } from './States.tsx'

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
/** The app's own API client (same signature in POS and store). */
export type DamagedRequest = <T>(method: Method, path: string, body?: unknown) => Promise<T>

export const DAMAGE_TYPES = {
  TORN: 'Torn',
  BROKEN: 'Broken',
  STAINED: 'Stained',
  EXPIRED: 'Expired',
  SUPPLIER_DEFECT: 'Defective from supplier',
  OTHER: 'Other',
} as const
export type DamageType = keyof typeof DAMAGE_TYPES

/** A product size picked by the app's own search (POS ScanBar or store VariantPicker). */
export type DamagedPick = { variantId: number; name: string }
type Place = { id: number; name: string }

type Entry = {
  id: number
  qty: number
  type: DamageType
  note: string | null
  createdAt: string
  canDelete: boolean
  /** Owner/developer only: the API strips it for everyone else. */
  costValue?: number
  location: Place
  createdBy: Place | null
  variant: { id: number; sku: string; label: string; product: { name: string } }
}
type ListResponse = { items: Entry[]; totals: { count: number; qty: number; costValue?: number }; staff: Place[] }
type Filters = { from: string; to: string; locationId: string; type: string; userId: string; q: string }

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Something went wrong. Try again.')

/**
 * Record a damaged product (stock goes down at once) and list what was recorded. Used by the POS (one shop, fixed)
 * and the store app (any location the user may use).
 */
export function DamagedProducts({ request, picker, shop }: {
  request: DamagedRequest
  /** Renders the product search; call onPick with the chosen size. */
  picker: (onPick: (p: DamagedPick) => void) => ReactNode
  /** POS: the current shop. Store: omitted, the user picks a location. */
  shop?: Place
}) {
  const [places, setPlaces] = useState<Place[] | null>(shop ? [shop] : null)
  const [pick, setPick] = useState<DamagedPick | null>(null)
  const [locationId, setLocationId] = useState(shop ? String(shop.id) : '')
  const [stock, setStock] = useState<number | null>(null)
  const [qty, setQty] = useState('1')
  const [type, setType] = useState<DamageType>('TORN')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [filters, setFilters] = useState<Filters>({ from: '', to: '', locationId: shop ? String(shop.id) : '', type: '', userId: '', q: '' })
  const [list, setList] = useState<{ data?: ListResponse; error?: string }>({})
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (shop) return
    request<{ items: Place[] }>('GET', '/damaged/locations').then((r) => setPlaces(r.items), () => setPlaces([]))
  }, [request, shop])

  useEffect(() => {
    if (!pick || !locationId) return
    let live = true
    setStock(null)
    request<{ quantity: number }>('GET', `/damaged/stock?variantId=${pick.variantId}&locationId=${locationId}`)
      .then((r) => live && setStock(r.quantity), () => live && setStock(null))
    return () => { live = false }
  }, [request, pick, locationId, reload])

  useEffect(() => {
    let live = true
    const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v !== ''))
    setList((l) => ({ data: l.data }))
    request<ListResponse>('GET', `/damaged?${params}`)
      .then((data) => live && setList({ data }), (err) => live && setList({ error: message(err) }))
    return () => { live = false }
  }, [request, filters, reload])

  const setFilter = (k: keyof Filters, v: string) => setFilters((f) => ({ ...f, [k]: v }))
  const n = Number(qty)
  const validQty = Number.isInteger(n) && n >= 1 && n <= 10_000

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!pick || !locationId || !validQty) return
    setSaving(true)
    setFormError(null)
    try {
      await request('POST', '/damaged', { variantId: pick.variantId, locationId: Number(locationId), qty: n, type, note: note.trim() || undefined })
      setSaved(`${pick.name}: ${n} recorded as damaged.`)
      setPick(null)
      setQty('1')
      setNote('')
      setReload((r) => r + 1)
    } catch (err) {
      setFormError(message(err))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (entry: Entry) => {
    if (!window.confirm(`Delete this entry? ${entry.qty} will go back into stock.`)) return
    try {
      await request('DELETE', `/damaged/${entry.id}`)
      setReload((r) => r + 1)
    } catch (err) {
      setList((l) => ({ ...l, error: message(err) }))
    }
  }

  const data = list.data
  return (
    <Page title="Damaged products" subtitle="Record a damaged item. It is taken out of stock at once." narrow>
      {picker((p) => { setPick(p); setSaved(null); setFormError(null) })}
      {saved && <Banner tone="success">{saved}</Banner>}

      {pick && (
        <Card title={pick.name}>
          <form onSubmit={submit} className="space-y-3">
            {!shop && (
              <Field label="Shop or store room">
                <Select required value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                  <option value="">Choose…</option>
                  {(places ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
              </Field>
            )}
            {locationId && (
              <p aria-live="polite">
                Current stock: <span className="font-semibold tabular-nums">{stock ?? '…'}</span>
              </p>
            )}
            <Field label="Quantity damaged">
              <Input type="number" inputMode="numeric" min={1} max={10_000} step={1} required value={qty} onChange={(e) => setQty(e.target.value)} className="w-40" />
            </Field>
            <Field label="Reason">
              <Select value={type} onChange={(e) => setType(e.target.value as DamageType)}>
                {Object.entries(DAMAGE_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            <Field label="Note (optional)">
              <Textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            {formError && <Banner tone="critical">{formError}</Banner>}
            <div className="flex gap-2">
              <Button type="submit" variant="primary" loading={saving} disabled={!locationId || !validQty}>Record damaged</Button>
              <Button onClick={() => setPick(null)}>Cancel</Button>
            </div>
          </form>
        </Card>
      )}

      <Card title="Recorded damage">
        <div className="mb-3 grid gap-2 sm:grid-cols-3">
          <Field label="From"><Input type="date" value={filters.from} onChange={(e) => setFilter('from', e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={filters.to} onChange={(e) => setFilter('to', e.target.value)} /></Field>
          {!shop && (
            <Field label="Shop">
              <Select value={filters.locationId} onChange={(e) => setFilter('locationId', e.target.value)}>
                <option value="">All</option>
                {(places ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
          )}
          <Field label="Reason">
            <Select value={filters.type} onChange={(e) => setFilter('type', e.target.value)}>
              <option value="">All</option>
              {Object.entries(DAMAGE_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label="Staff">
            <Select value={filters.userId} onChange={(e) => setFilter('userId', e.target.value)}>
              <option value="">All</option>
              {(data?.staff ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Search"><Input type="search" placeholder="Product or SKU" value={filters.q} onChange={(e) => setFilter('q', e.target.value)} /></Field>
        </div>

        {list.error ? (
          <ErrorState message={list.error} onRetry={() => setReload((r) => r + 1)} />
        ) : !data ? (
          <LoadingState label="Loading damaged products" />
        ) : data.items.length === 0 ? (
          <EmptyState heading="Nothing recorded">No damaged products match these filters.</EmptyState>
        ) : (
          <>
            <p className="mb-2 text-sm">
              {data.totals.count} entries · <span className="font-semibold tabular-nums">{data.totals.qty}</span> items
              {data.totals.costValue !== undefined && <> · cost value <span className="font-semibold tabular-nums">{rupees(data.totals.costValue)}</span></>}
            </p>
            <ul className="divide-y divide-line">
              {data.items.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="font-medium">{e.variant.product.name} · {e.variant.label} <span className="text-ink/60">({e.variant.sku})</span></p>
                    <p className="text-sm text-ink/70">
                      {e.qty} · {DAMAGE_TYPES[e.type]} · {e.location.name} · {e.createdBy?.name ?? 'Unknown'} · {when(e.createdAt)}
                      {e.costValue !== undefined && ` · ${rupees(e.costValue)}`}
                    </p>
                    {e.note && <p className="text-sm">{e.note}</p>}
                  </div>
                  {e.canDelete && <Button size="sm" variant="critical" onClick={() => void remove(e)}>Delete</Button>}
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </Page>
  )
}
