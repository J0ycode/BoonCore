import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { Button, Card, ErrorState, LoadingState, Page } from '@boon/ui'
import { formatDate, formatDateTime, formatPaise } from '../../lib/format.ts'
import { fetchReturn, RETURN_REASONS, returnsQueryKey } from '../../lib/purchases.ts'
import { errorMessage } from '../inventory/shared.tsx'

// Print only the debit note: hide the app shell around it.
const PRINT_CSS = `@media print {
  body * { visibility: hidden; }
  .debit-note, .debit-note * { visibility: visible; }
  .debit-note { position: absolute; inset: 0 auto auto 0; width: 100%; }
  .no-print { display: none !important; }
}`

/** One purchase return as a debit note, printable. */
export function PurchaseReturnPage() {
  const id = Number(useParams().id)
  const ret = useQuery({ queryKey: [...returnsQueryKey, id], queryFn: () => fetchReturn(id), enabled: Number.isInteger(id) && id > 0 })
  const r = ret.data

  return (
    <Page title={r ? `Debit note ${r.number}` : 'Debit note'} subtitle={r?.supplier?.name} backTo="/purchase-bills/returns" backLabel="Return supplier products" narrow
      primaryAction={r ? <Button onClick={() => window.print()} className="no-print">Print</Button> : undefined}>
      <style>{PRINT_CSS}</style>
      {ret.isPending ? (
        <LoadingState label="Loading debit note…" />
      ) : ret.isError || !r ? (
        <ErrorState message={errorMessage(ret.error, 'Could not load this return.')} onRetry={() => ret.refetch()} />
      ) : (
        <Card className="debit-note">
          <div className="grid gap-4 text-sm">
            <header className="flex flex-wrap justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold">Debit note {r.number}</h2>
                <p>Date: {formatDate(r.returnDate)}</p>
                {r.bill ? (
                  <p>
                    Against bill <Link to={`/purchase-bills/${r.bill.id}`} className="underline">{r.bill.billNumber ?? `#${r.bill.id}`}</Link>
                    {r.bill.billDate && ` dated ${formatDate(r.bill.billDate)}`}
                  </p>
                ) : (
                  <p>Not against a bill</p>
                )}
              </div>
              {r.supplier && (
                <address className="not-italic">
                  <p className="font-medium">{r.supplier.name}</p>
                  {r.supplier.gstin && <p>GSTIN {r.supplier.gstin}</p>}
                  {r.supplier.address && <p>{r.supplier.address}</p>}
                  {r.supplier.phone && <p>{r.supplier.phone}</p>}
                </address>
              )}
            </header>
            <table className="w-full border-collapse">
              <caption className="sr-only">Returned items</caption>
              <thead>
                <tr className="border-b text-left">
                  <th scope="col" className="py-1">Item</th>
                  <th scope="col" className="py-1">HSN</th>
                  <th scope="col" className="py-1 text-right">Qty</th>
                  <th scope="col" className="py-1 text-right">Taxable</th>
                  <th scope="col" className="py-1 text-right">Tax</th>
                </tr>
              </thead>
              <tbody>
                {r.items.map((i) => (
                  <tr key={i.id} className="border-b">
                    <td className="py-1">{i.variant.product.name} · {i.variant.label}<span className="block text-ink/70">{i.billItem ? i.billItem.description : 'Not on the bill'} · from {i.location.name}</span></td>
                    <td className="py-1">{i.billItem?.hsn ?? '—'}</td>
                    <td className="py-1 text-right">{i.qty}</td>
                    <td className="py-1 text-right">{formatPaise(i.subtotal)}</td>
                    <td className="py-1 text-right">{formatPaise(i.tax)}{(i.billItem?.taxPct ?? i.taxPct) != null && ` (${i.billItem?.taxPct ?? i.taxPct}%)`}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><th scope="row" colSpan={3} className="py-1 text-right">Taxable</th><td colSpan={2} className="py-1 text-right">{formatPaise(r.subtotal)}</td></tr>
                <tr><th scope="row" colSpan={3} className="py-1 text-right">Tax</th><td colSpan={2} className="py-1 text-right">{formatPaise(r.tax)}</td></tr>
                <tr><th scope="row" colSpan={3} className="py-1 text-right">Total</th><td colSpan={2} className="py-1 text-right font-semibold">{formatPaise(r.total)}</td></tr>
              </tfoot>
            </table>
            <p>Reason: {RETURN_REASONS[r.reason]}{r.note && ` — ${r.note}`}</p>
            <p className="text-ink/70">Recorded by {r.createdBy.name}, {formatDateTime(r.createdAt)}</p>
          </div>
        </Card>
      )}
    </Page>
  )
}
