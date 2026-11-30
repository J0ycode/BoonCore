import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { Banner, Button, ButtonLink, Card, Dialog, ErrorState, Field, FieldGroup, Input, LoadingState, Page, Select, Spinner, Textarea, ResponsiveTable, StickyActionBar } from '@boon/ui'
import { formatDateTime, formatPaise, parseRupees } from '../../lib/format.ts'
import {
  billQueryKey,
  discardBill,
  fetchBill,
  fetchSuppliers,
  isReading,
  purchasesQueryKey,
  saveBill,
  suppliersQueryKey,
  type Bill,
  type SupplierInput,
} from '../../lib/purchases.ts'
import { BillDeleteDialog, useCanDelete } from '../../components/StoreDeleteDialogs.tsx'
import { errorMessage } from '../inventory/shared.tsx'
import { BillFiling } from './BillFiling.tsx'
import { BillPreview } from './BillParts.tsx'
import { BillPayment } from './BillPayment.tsx'
import { BillReturns } from './BillReturns.tsx'
import { BillStatusBadge } from './PurchaseBillsPage.tsx'

const NEW_SUPPLIER = 'new'
const rupees = (paise: number | null) => (paise === null ? '' : (paise / 100).toFixed(2).replace(/\.00$/, ''))

function BillViewer({ bill }: { bill: Bill }) {
  return (
    <Card title="Bill">
      <BillPreview bill={bill} />
    </Card>
  )
}

/** The bill's details: a filed copy with supplier, number, date and totals. Stock is added from Products. */
function DraftForm({ bill }: { bill: Bill }) {
  const queryClient = useQueryClient()
  const suppliers = useQuery({ queryKey: suppliersQueryKey, queryFn: () => fetchSuppliers() })
  const [supplierChoice, setSupplierChoice] = useState(bill.supplierId ? String(bill.supplierId) : '')
  const [newSupplier, setNewSupplier] = useState<SupplierInput>({ name: '', gstin: null, phone: null, email: null, address: null, notes: null })
  const [billNumber, setBillNumber] = useState(bill.billNumber ?? '')
  const [billDate, setBillDate] = useState(bill.billDate?.slice(0, 10) ?? '')
  const [total, setTotal] = useState(rupees(bill.total))
  const [tax, setTax] = useState(rupees(bill.tax))
  const [discarding, setDiscarding] = useState(false)
  const [reason, setReason] = useState('')

  const isNew = supplierChoice === NEW_SUPPLIER
  const input = () => ({
    supplierId: isNew ? null : Number(supplierChoice) || null,
    ...(isNew && newSupplier.name.trim() ? { newSupplier: { ...newSupplier, name: newSupplier.name.trim() } } : {}),
    billNumber: billNumber.trim() || null,
    billDate: billDate || null,
    subtotal: bill.subtotal,
    tax: tax.trim() ? parseRupees(tax) : null,
    total: total.trim() ? parseRupees(total) : null,
  })
  const done = (next: Bill) => {
    // A supplier created inline on save is picked from now on, so a retry never creates it twice.
    if (next.supplierId) setSupplierChoice(String(next.supplierId))
    queryClient.setQueryData(billQueryKey(bill.id), next)
    void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
  }
  const save = useMutation({ mutationFn: () => saveBill(bill.id, input()), onSuccess: done })
  const discard = useMutation({ mutationFn: () => discardBill(bill.id, reason.trim()), onSuccess: (next) => { setDiscarding(false); done(next) } })
  const busy = save.isPending || discard.isPending
  // Stock added with this bill linked keeps it: it can no longer be discarded.
  const linked = bill.items.some((i) => i.received)

  return (
    <div className="grid gap-4">
      <Card title="Bill details">
        <div className="grid gap-4">
          <Field label="Supplier" help="Optional.">
            <Select value={supplierChoice} onChange={(e) => setSupplierChoice(e.target.value)} disabled={suppliers.isPending}>
              <option value="">None</option>
              {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}{s.gstin ? ` · ${s.gstin}` : ''}</option>)}
              <option value={NEW_SUPPLIER}>+ New supplier</option>
            </Select>
          </Field>
          {isNew && (
            <FieldGroup>
              <Field label="Supplier name"><Input value={newSupplier.name} onChange={(e) => setNewSupplier({ ...newSupplier, name: e.target.value })} maxLength={160} /></Field>
              <Field label="GSTIN">
                <Input value={newSupplier.gstin ?? ''} onChange={(e) => setNewSupplier({ ...newSupplier, gstin: e.target.value.toUpperCase() || null })} maxLength={15} />
              </Field>
              <Field label="Phone"><Input value={newSupplier.phone ?? ''} onChange={(e) => setNewSupplier({ ...newSupplier, phone: e.target.value || null })} maxLength={20} /></Field>
              <Field label="Address"><Input value={newSupplier.address ?? ''} onChange={(e) => setNewSupplier({ ...newSupplier, address: e.target.value || null })} maxLength={300} /></Field>
            </FieldGroup>
          )}
          <FieldGroup columns={3}>
            <Field label="Bill number"><Input value={billNumber} onChange={(e) => setBillNumber(e.target.value)} maxLength={40} /></Field>
            <Field label="Bill date"><Input type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} /></Field>
            <Field label="Tax on bill (₹)"><Input inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} /></Field>
            <Field label="Bill total (₹)"><Input inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} /></Field>
          </FieldGroup>
        </div>
      </Card>

      {save.isError && <Banner tone="critical">{errorMessage(save.error)}</Banner>}
      {save.isSuccess && !save.isPending && <Banner tone="success">Bill saved.</Banner>}
      {!linked && (
        <div className="flex flex-wrap gap-2">
          <Button variant="critical" onClick={() => setDiscarding(true)} disabled={busy}>Discard</Button>
        </div>
      )}
      {/* Save stays in reach above the phone tab bar. */}
      <StickyActionBar>
        <Button variant="primary" onClick={() => save.mutate()} loading={save.isPending} loadingLabel="Saving…" disabled={busy}>Save</Button>
      </StickyActionBar>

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
            { id: 'returned', header: 'Returned', numeric: true, cell: (i) => (i.returnedQty ? i.returnedQty : '—') },
            { id: 'cost', header: 'Cost', numeric: true, cell: (i) => (i.unitCost === null ? '—' : formatPaise(i.unitCost)) },
            { id: 'amount', header: 'Amount', numeric: true, cell: (i) => (i.amount === null ? '—' : formatPaise(i.amount)) },
          ]}
          card={{
            primary: (i) => i.description,
            secondary: (i) =>
              `${i.variant ? `${i.variant.product.name} · ${i.variant.label}` : 'Not matched'} · ${i.qty} × ${i.unitCost === null ? '—' : formatPaise(i.unitCost)}${i.returnedQty ? ` · ${i.returnedQty} returned` : ''}`,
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
          {!(b.status === 'DRAFT' && isReading(b.extractStatus)) && <BillPayment key={`${b.id}-pay-${b.paymentStatus}-${b.amountPaid}-${b.dueDate}`} bill={b} />}
          {b.status !== 'DRAFT' && <BillReturns bill={b} />}
          <BillFiling bill={b} />
        </div>
      )}
    </Page>
  )
}
