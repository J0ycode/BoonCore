import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Banner, Button, ButtonLink, Card, Dialog, ErrorState, Field, FieldGroup, Input, LoadingState, Page, Select, Spinner, Textarea, ResponsiveTable, StickyActionBar } from '@boon/ui'
import { formatDateTime, formatPaise, parseRupees } from '../../lib/format.ts'
import {
  billFileUrl,
  billQueryKey,
  discardBill,
  draftItems,
  fetchBill,
  fetchSuppliers,
  isReading,
  purchasesQueryKey,
  rereadBill,
  saveBill,
  suppliersQueryKey,
  toItemInput,
  totalsCheck,
  verifyBill,
  verifyProblems,
  type Bill,
  type DraftItem,
  type SupplierInput,
} from '../../lib/purchases.ts'
import { BillDeleteDialog, useCanDelete } from '../../components/StoreDeleteDialogs.tsx'
import { errorMessage, useLocations } from '../inventory/shared.tsx'
import { BillFiling } from './BillFiling.tsx'
import { BillItemsEditor } from './BillItemsEditor.tsx'
import { BillStatusBadge } from './PurchaseBillsPage.tsx'

const NEW_SUPPLIER = 'new'
const rupees = (paise: number | null) => (paise === null ? '' : (paise / 100).toFixed(2).replace(/\.00$/, ''))

/** Loads one private bill file with the session cookie and shows it from a blob: URL (the store pages may not frame the API). */
function BillViewer({ bill }: { bill: Bill }) {
  const [index, setIndex] = useState(0)
  const file = bill.files[index]
  const blob = useQuery({
    queryKey: [...billQueryKey(bill.id), 'file', index],
    queryFn: async () => {
      const res = await fetch(billFileUrl(bill.id, index), { credentials: 'same-origin' })
      if (!res.ok) throw new Error('file')
      return res.blob()
    },
    enabled: Boolean(file),
    staleTime: Infinity,
  })
  const [url, setUrl] = useState<string | null>(null)
  // Object URLs are a browser resource: create one per loaded file and revoke it when it changes.
  useEffect(() => {
    if (!blob.data) return
    const u = URL.createObjectURL(blob.data)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob.data])

  return (
    <Card title="Bill" actions={url ? <a href={url} target="_blank" rel="noreferrer" className="text-sm font-medium text-indigo hover:underline">Open full size</a> : undefined} flush>
      {bill.files.length > 1 && (
        <div className="flex flex-wrap gap-1 border-b border-line p-2" role="group" aria-label="Pages">
          {bill.files.map((f) => (
            <Button key={f.index} size="sm" variant={f.index === index ? 'primary' : 'secondary'} aria-pressed={f.index === index} onClick={() => setIndex(f.index)}>
              Page {f.index + 1}
            </Button>
          ))}
        </div>
      )}
      <div className="max-h-[75vh] overflow-auto bg-mist/40 p-2">
        {blob.isPending ? (
          <LoadingState label="Loading bill…" />
        ) : blob.isError || !url ? (
          <ErrorState message="Could not load the bill file." onRetry={() => blob.refetch()} />
        ) : file?.mime === 'application/pdf' ? (
          <iframe src={url} title={`Bill page ${index + 1}`} className="h-[70vh] w-full rounded border border-line bg-white" />
        ) : (
          <img src={url} alt={`Bill from ${bill.supplier?.name ?? 'supplier'}, page ${index + 1}`} className="w-full rounded border border-line bg-white" />
        )}
      </div>
    </Card>
  )
}

/** The draft review form. Keyed by bill id + read state, so it starts again from the server copy when reading finishes. */
function DraftForm({ bill }: { bill: Bill }) {
  const queryClient = useQueryClient()
  const locations = useLocations()
  const suppliers = useQuery({ queryKey: suppliersQueryKey, queryFn: () => fetchSuppliers() })
  const parsedSupplier = bill.extracted?.parsed?.supplier
  const [supplierChoice, setSupplierChoice] = useState(bill.supplierId ? String(bill.supplierId) : parsedSupplier?.name ? NEW_SUPPLIER : '')
  const [newSupplier, setNewSupplier] = useState<SupplierInput>({
    name: parsedSupplier?.name ?? '',
    gstin: parsedSupplier?.gstin ?? null,
    phone: parsedSupplier?.phone ?? null,
    email: parsedSupplier?.email ?? null,
    address: parsedSupplier?.address ?? null,
    notes: null,
  })
  const [billNumber, setBillNumber] = useState(bill.billNumber ?? bill.extracted?.duplicateOf?.billNumber ?? '')
  const [billDate, setBillDate] = useState(bill.billDate?.slice(0, 10) ?? '')
  const [locationId, setLocationId] = useState(bill.locationId ? String(bill.locationId) : '')
  const [total, setTotal] = useState(rupees(bill.total))
  const [tax, setTax] = useState(rupees(bill.tax))
  const [items, setItems] = useState<DraftItem[]>(() => draftItems(bill))
  const [confirming, setConfirming] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [reason, setReason] = useState('')

  const isNew = supplierChoice === NEW_SUPPLIER
  const totalP = total.trim() ? parseRupees(total) : null
  const check = totalsCheck(items, totalP)
  const problems = verifyProblems({
    supplierId: isNew ? null : Number(supplierChoice) || null,
    newSupplierName: isNew ? newSupplier.name : undefined,
    billNumber,
    billDate,
    locationId: Number(locationId) || null,
    items,
  })

  const input = () => ({
    supplierId: isNew ? null : Number(supplierChoice) || null,
    ...(isNew && newSupplier.name.trim() ? { newSupplier: { ...newSupplier, name: newSupplier.name.trim() } } : {}),
    billNumber: billNumber.trim() || null,
    billDate: billDate || null,
    locationId: Number(locationId) || null,
    subtotal: bill.subtotal,
    tax: tax.trim() ? parseRupees(tax) : null,
    total: totalP,
    items: items.map(toItemInput),
  })
  const done = (next: Bill) => {
    // A supplier created inline on save is picked from now on, so a retry never creates it twice.
    if (next.supplierId) setSupplierChoice(String(next.supplierId))
    queryClient.setQueryData(billQueryKey(bill.id), next)
    void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
  }
  const save = useMutation({ mutationFn: () => saveBill(bill.id, input()), onSuccess: done })
  const verify = useMutation({
    mutationFn: async () => {
      done(await saveBill(bill.id, input()))
      return verifyBill(bill.id)
    },
    onSuccess: (next) => {
      setConfirming(false)
      done(next)
    },
  })
  const discard = useMutation({ mutationFn: () => discardBill(bill.id, reason.trim()), onSuccess: (next) => { setDiscarding(false); done(next) } })
  const reread = useMutation({ mutationFn: () => rereadBill(bill.id), onSuccess: () => void queryClient.invalidateQueries({ queryKey: billQueryKey(bill.id) }) })
  const busy = save.isPending || verify.isPending || discard.isPending
  const stockLocations = locations.data?.filter((l) => l.active && l.type !== 'ONLINE') ?? []
  const parsed = bill.extracted?.parsed

  return (
    <div className="grid gap-4">
      {bill.extracted?.duplicateOf && (
        <Banner tone="warning" title="This bill may already be entered">
          Bill {bill.extracted.duplicateOf.billNumber} from this supplier is already on{' '}
          <Link className="font-medium underline" to={`/purchase-bills/${bill.extracted.duplicateOf.id}`}>bill #{bill.extracted.duplicateOf.id}</Link>. Discard this one if it is the same bill.
        </Banner>
      )}
      {bill.extractStatus === 'FAILED' && <Banner tone="warning" title="The bill could not be read">{bill.extractError ?? 'Fill in the details by hand.'}</Banner>}
      {bill.extracted?.notes.map((n) => <Banner key={n} tone="info">{n}</Banner>)}
      {parsed && (
        <p className="text-sm text-ink/70">
          Read from {bill.extracted?.source.includes('pdf-text') ? 'the PDF text' : 'the photo'} · confidence {bill.confidence ?? 0}% ·{' '}
          {parsed.checks.rowsChecked ? `${parsed.checks.rowsOk} of ${parsed.checks.rowsChecked} lines add up` : 'no lines checked'}
          {parsed.layout === 'template' ? ' · used this supplier’s saved layout' : ''}. Highlighted cells need a look.
        </p>
      )}

      <Card title="Bill details">
        <div className="grid gap-4">
          <Field label="Supplier">
            <Select value={supplierChoice} onChange={(e) => setSupplierChoice(e.target.value)} disabled={suppliers.isPending}>
              <option value="">Choose…</option>
              {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}{s.gstin ? ` · ${s.gstin}` : ''}</option>)}
              <option value={NEW_SUPPLIER}>+ New supplier</option>
            </Select>
          </Field>
          {!isNew && (bill.extracted?.supplierSuggestions.length ?? 0) > 0 && !bill.supplierId && (
            <p className="text-xs text-ink/60">
              Looks like:{' '}
              {bill.extracted?.supplierSuggestions.map((s) => (
                <Button key={s.id} size="sm" variant="plain" onClick={() => setSupplierChoice(String(s.id))}>{s.name}</Button>
              ))}
            </p>
          )}
          {isNew && (
            <FieldGroup>
              <Field label="Supplier name"><Input value={newSupplier.name} onChange={(e) => setNewSupplier({ ...newSupplier, name: e.target.value })} maxLength={160} /></Field>
              <Field label="GSTIN" help={parsedSupplier?.gstin && !parsedSupplier.gstinValid ? 'Read from the bill but its check digit is wrong: check it.' : undefined}>
                <Input value={newSupplier.gstin ?? ''} onChange={(e) => setNewSupplier({ ...newSupplier, gstin: e.target.value.toUpperCase() || null })} maxLength={15} />
              </Field>
              <Field label="Phone"><Input value={newSupplier.phone ?? ''} onChange={(e) => setNewSupplier({ ...newSupplier, phone: e.target.value || null })} maxLength={20} /></Field>
              <Field label="Address"><Input value={newSupplier.address ?? ''} onChange={(e) => setNewSupplier({ ...newSupplier, address: e.target.value || null })} maxLength={300} /></Field>
            </FieldGroup>
          )}
          <FieldGroup columns={3}>
            <Field label="Bill number"><Input value={billNumber} onChange={(e) => setBillNumber(e.target.value)} maxLength={40} /></Field>
            <Field label="Purchase date"><Input type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} /></Field>
            <Field label="Stock goes into">
              <Select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                <option value="">Choose…</option>
                {stockLocations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </Select>
            </Field>
            <Field label="Tax on bill (₹)"><Input inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} /></Field>
            <Field label="Bill total (₹)"><Input inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} /></Field>
          </FieldGroup>
        </div>
      </Card>

      <Card title="Items" subtitle="Cost is the bill rate per unit. Tick Update to change the product's MRP or selling price when stock is added.">
        <BillItemsEditor items={items} onChange={setItems} suggestions={bill.extracted?.itemSuggestions ?? {}} disabled={busy} />
        <dl className="mt-4 grid gap-1 text-sm sm:grid-cols-3">
          <div><dt className="text-ink/60">Lines total</dt><dd className="font-medium tabular-nums">{formatPaise(check.sum)}</dd></div>
          <div><dt className="text-ink/60">Units</dt><dd className="font-medium tabular-nums">{check.units}</dd></div>
          <div>
            <dt className="text-ink/60">Against bill total</dt>
            <dd className={`font-medium ${check.ok === false ? 'text-warning' : check.ok ? 'text-success' : ''}`}>
              {check.diff === null ? 'Enter the bill total' : check.ok ? 'Matches' : `Off by ${formatPaise(Math.abs(check.diff))}`}
            </dd>
          </div>
        </dl>
      </Card>

      {(save.isError || verify.isError) && <Banner tone="critical">{errorMessage(save.error ?? verify.error)}</Banner>}
      {save.isSuccess && !save.isPending && <Banner tone="success">Draft saved.</Banner>}
      {problems.length > 0 && (
        <Banner tone="info" title="Before adding stock">
          <ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </Banner>
      )}
      <div className="flex flex-wrap gap-2">
        {bill.files.length > 0 && (
          <Button onClick={() => reread.mutate()} loading={reread.isPending} loadingLabel="Starting…" disabled={busy}>Read bill again</Button>
        )}
        <Button variant="critical" onClick={() => setDiscarding(true)} disabled={busy}>Discard</Button>
      </div>
      {/* Save and Verify stay in reach above the phone tab bar while staff work down a long bill. */}
      <StickyActionBar>
        <Button onClick={() => save.mutate()} loading={save.isPending} loadingLabel="Saving…" disabled={busy}>Save draft</Button>
        <Button variant="primary" disabled={problems.length > 0 || busy} onClick={() => setConfirming(true)}>Verify & add stock</Button>
      </StickyActionBar>
      {reread.isError && <Banner tone="critical">{errorMessage(reread.error)}</Banner>}

      <Dialog open={confirming} title="Add this stock?" onClose={() => setConfirming(false)}>
        <p className="text-sm">
          {check.units} units on {items.length} lines go into {stockLocations.find((l) => String(l.id) === locationId)?.name ?? 'the chosen location'}.
          {items.some((i) => i.updateMrp || i.updatePrice) ? ' Ticked MRP and selling prices are updated on the products.' : ''} This cannot be undone from here.
        </p>
        {verify.isError && <Banner tone="critical">{errorMessage(verify.error)}</Banner>}
        <div className="mt-4 flex gap-2">
          <Button variant="primary" onClick={() => verify.mutate()} loading={verify.isPending} loadingLabel="Adding stock…">Add stock</Button>
          <Button onClick={() => setConfirming(false)}>Cancel</Button>
        </div>
      </Dialog>
      <Dialog open={discarding} title="Discard this bill?" onClose={() => setDiscarding(false)} dismissible={false}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (reason.trim().length >= 3) discard.mutate()
          }}
          className="grid gap-3"
        >
          <Field label="Reason" help="For example: duplicate upload, wrong supplier, unreadable photo.">
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={3} />
          </Field>
          {discard.isError && <Banner tone="critical">{errorMessage(discard.error)}</Banner>}
          <div className="flex gap-2">
            <Button type="submit" variant="critical" disabled={reason.trim().length < 3} loading={discard.isPending} loadingLabel="Discarding…">Discard bill</Button>
            <Button onClick={() => setDiscarding(false)}>Cancel</Button>
          </div>
        </form>
      </Dialog>
    </div>
  )
}

/** Verified or discarded bills are a read-only record. */
function BillRecord({ bill }: { bill: Bill }) {
  return (
    <div className="grid gap-4">
      {bill.status === 'DISCARDED' && <Banner tone="info" title="Discarded">{bill.discardReason}</Banner>}
      {bill.status === 'VERIFIED' && (
        <Banner tone="success" title="Stock added">
          By {bill.verifiedBy?.name ?? 'staff'}{bill.verifiedAt ? ` on ${formatDateTime(bill.verifiedAt)}` : ''} into {bill.location?.name ?? '—'}.
          <div className="mt-2"><ButtonLink size="sm" to={`/labels?bill=${bill.id}`}>Print labels</ButtonLink></div>
        </Banner>
      )}
      <Card title="Items" flush>
        <ResponsiveTable
          label="Bill items"
          rows={bill.items}
          rowKey={(i) => i.id}
          columns={[
            { id: 'desc', header: 'Item on bill', cell: (i) => i.description },
            { id: 'product', header: 'Product', cell: (i) => <span className="text-ink/80">{i.variant ? `${i.variant.product.name} · ${i.variant.label}` : '—'}</span> },
            { id: 'qty', header: 'Qty', numeric: true, cell: (i) => i.qty },
            { id: 'cost', header: 'Cost', numeric: true, cell: (i) => (i.unitCost === null ? '—' : formatPaise(i.unitCost)) },
            { id: 'amount', header: 'Amount', numeric: true, cell: (i) => (i.amount === null ? '—' : formatPaise(i.amount)) },
          ]}
          card={{
            primary: (i) => i.description,
            secondary: (i) =>
              `${i.variant ? `${i.variant.product.name} · ${i.variant.label}` : 'Not matched'} · ${i.qty} × ${i.unitCost === null ? '—' : formatPaise(i.unitCost)}`,
            trailing: (i) => <span className="font-medium">{i.amount === null ? '—' : formatPaise(i.amount)}</span>,
          }}
        />
      </Card>
    </div>
  )
}

export function PurchaseBillPage() {
  const id = Number(useParams().id)
  const bill = useQuery({
    queryKey: billQueryKey(id),
    queryFn: () => fetchBill(id),
    enabled: Number.isInteger(id) && id > 0,
    // Polls while the server reads the bill.
    refetchInterval: (query) => (query.state.data && query.state.data.status === 'DRAFT' && isReading(query.state.data.extractStatus) ? 2000 : false),
  })
  const b = bill.data
  const canDelete = useCanDelete()
  const [deleteOpen, setDeleteOpen] = useState(false)
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  return (
    <Page
      title={b ? (b.supplier?.name ?? `Bill #${b.id}`) : 'Purchase bill'}
      subtitle={b ? `${b.billNumber ? `Bill ${b.billNumber} · ` : ''}uploaded by ${b.uploadedBy.name} ${formatDateTime(b.createdAt)}` : undefined}
      titleMeta={b ? <BillStatusBadge bill={b} /> : undefined}
      backTo="/purchase-bills"
      backLabel="Purchase bills"
      actions={b && canDelete && b.status !== 'VERIFIED' ? [{ label: 'Delete bill', icon: 'trash', critical: true, onSelect: () => setDeleteOpen(true) }] : []}
    >
      {b && (
        <BillDeleteDialog
          bill={deleteOpen ? { id: b.id, title: b.supplier?.name ?? `Bill #${b.id}` } : null}
          onClose={() => setDeleteOpen(false)}
          onDeleted={() => {
            setDeleteOpen(false)
            void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
            navigate('/purchase-bills', { replace: true })
          }}
        />
      )}
      {bill.isPending ? (
        <LoadingState label="Loading bill…" />
      ) : bill.isError || !b ? (
        <ErrorState message={errorMessage(bill.error, 'Could not load this bill.')} onRetry={() => bill.refetch()} />
      ) : (
        <div className={b.files.length > 0 ? 'grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]' : 'grid gap-6'}>
          {b.files.length > 0 && <div className="xl:sticky xl:top-4 xl:self-start"><BillViewer bill={b} /></div>}
          {b.status === 'DRAFT' && isReading(b.extractStatus) ? (
            <Card>
              <div className="flex items-center gap-3 py-10" role="status">
                <Spinner />
                <span>Reading bill… This takes a few seconds for a PDF and up to a minute for a photo.</span>
              </div>
            </Card>
          ) : b.status === 'DRAFT' ? (
            <DraftForm key={`${b.id}-${b.extractStatus}`} bill={b} />
          ) : (
            <BillRecord bill={b} />
          )}
          <BillFiling bill={b} />
        </div>
      )}
    </Page>
  )
}
