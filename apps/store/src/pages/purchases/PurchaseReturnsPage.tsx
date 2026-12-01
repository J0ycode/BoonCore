import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { Button, Card, EmptyState, ErrorState, Field, FieldGroup, Input, LoadingState, Page, Pagination, ResponsiveTable, Select } from '@boon/ui'
import { formatDate, formatPaise } from '../../lib/format.ts'
import { fetchReturns, fetchSuppliers, RETURN_REASONS, returnsQueryKey, suppliersQueryKey, type ReturnFilters } from '../../lib/purchases.ts'
import { errorMessage } from '../inventory/shared.tsx'
import { NewReturnDialog } from './ReturnExtras.tsx'

/** Every purchase return (debit note), filtered by supplier, bill number and return date. */
export function PurchaseReturnsPage() {
  const [f, setF] = useState<ReturnFilters>({ page: 1 })
  const [creating, setCreating] = useState(false)
  const set = (patch: ReturnFilters) => setF({ ...f, ...patch, page: patch.page ?? 1 })
  const suppliers = useQuery({ queryKey: suppliersQueryKey, queryFn: () => fetchSuppliers() })
  const list = useQuery({ queryKey: [...returnsQueryKey, f], queryFn: () => fetchReturns(f), placeholderData: keepPreviousData })

  return (
    <Page title="Return supplier products" subtitle="Goods sent back to suppliers, with their debit notes" backTo="/purchase-bills" backLabel="Purchase bills"
      primaryAction={<Button variant="primary" onClick={() => setCreating(true)}>New return</Button>}>
      {creating && <NewReturnDialog onClose={() => setCreating(false)} />}
      <Card>
        <FieldGroup columns={2}>
          <Field label="Supplier">
            <Select value={f.supplierId ?? ''} onChange={(e) => set({ supplierId: e.target.value ? Number(e.target.value) : undefined })}>
              <option value="">All suppliers</option>
              {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Bill number"><Input value={f.billNumber ?? ''} onChange={(e) => set({ billNumber: e.target.value || undefined })} maxLength={60} /></Field>
          <Field label="From"><Input type="date" value={f.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} /></Field>
          <Field label="To"><Input type="date" value={f.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} /></Field>
        </FieldGroup>
      </Card>
      <div className="mt-4">
        {list.isPending ? (
          <LoadingState label="Loading returns…" />
        ) : list.isError ? (
          <ErrorState message={errorMessage(list.error, 'Could not load returns.')} onRetry={() => list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState heading="No purchase returns">Return items from a purchase bill, or start a new return, and they show here.</EmptyState>
        ) : (
          <Card flush>
            <ResponsiveTable
              label="Purchase returns"
              rows={list.data.items}
              rowKey={(r) => r.id}
              columns={[
                { id: 'no', header: 'Debit note', cell: (r) => <Link to={`/purchase-bills/returns/${r.id}`} className="font-medium underline">{r.number}</Link> },
                { id: 'date', header: 'Date', cell: (r) => formatDate(r.returnDate) },
                { id: 'supplier', header: 'Supplier', cell: (r) => r.supplier?.name ?? '—' },
                { id: 'bill', header: 'Bill', cell: (r) => (r.bill ? <Link to={`/purchase-bills/${r.bill.id}`} className="underline">{r.bill.billNumber ?? `#${r.bill.id}`}</Link> : 'No bill') },
                { id: 'reason', header: 'Reason', cell: (r) => RETURN_REASONS[r.reason] },
                { id: 'units', header: 'Units', numeric: true, cell: (r) => r.items.reduce((s, i) => s + i.qty, 0) },
                { id: 'total', header: 'Value', numeric: true, cell: (r) => formatPaise(r.total) },
              ]}
              card={{
                primary: (r) => <Link to={`/purchase-bills/returns/${r.id}`} className="font-medium underline">{r.number}</Link>,
                secondary: (r) => `${r.supplier?.name ?? 'No supplier'} · ${r.bill ? `bill ${r.bill.billNumber ?? `#${r.bill.id}`}` : 'no bill'} · ${formatDate(r.returnDate)}`,
                trailing: (r) => <span className="font-medium">{formatPaise(r.total)}</span>,
              }}
            />
            <Pagination page={list.data.page} total={list.data.total} pageSize={list.data.pageSize} noun="returns" onPage={(page) => set({ page })} />
          </Card>
        )}
      </div>
    </Page>
  )
}
