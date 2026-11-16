import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Card, ErrorState, Skeleton } from '@boon/ui'
import { fetchMe, meQueryKey } from '../../lib/api.ts'
import { formatDateTime } from '../../lib/format.ts'
import { fetchStockSummary, stockSummaryQueryKey, type Product, type StockSummary } from '../../lib/products.ts'
import { canManagePurchases } from '../../lib/purchases.ts'

function sourceText(s: StockSummary['recent'][number]['source']) {
  if (s.kind === 'PURCHASE_BILL') return s.billId === null ? 'Purchase bill' : `Purchase bill ${s.billNo ?? `#${s.billId}`}`
  return s.kind === 'RECEIVE' ? 'Received' : 'Adjustment'
}

/** Units added (purchase bills, receipts, positive adjustments), current stock per location and units sold. */
export function StockAddedCard({ product }: { product: Product }) {
  const summary = useQuery({ queryKey: stockSummaryQueryKey(product.id), queryFn: () => fetchStockSummary(product.id) })
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  // Purchase bills are owner/developer only, so only they get the link.
  const billLinks = me.data ? canManagePurchases(me.data) : false

  const perLocation = new Map<number, { name: string; qty: number }>()
  for (const v of product.variants) {
    for (const inv of v.inventory) {
      const row = perLocation.get(inv.location.id) ?? { name: inv.location.name, qty: 0 }
      row.qty += inv.quantity
      perLocation.set(inv.location.id, row)
    }
  }

  return (
    <Card title="Stock added">
      {summary.isPending ? (
        <><Skeleton className="h-24 w-full" /><span className="sr-only">Loading stock…</span></>
      ) : summary.isError ? (
        <ErrorState message={summary.error.message} onRetry={() => void summary.refetch()} />
      ) : (
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-2 gap-3">
            <div>
              <dt className="text-xs text-ink/60">Units added</dt>
              <dd className="text-xl font-semibold tabular-nums">{summary.data.totalAdded}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink/60">Units sold</dt>
              <dd className="text-xl font-semibold tabular-nums">{summary.data.totalSold}</dd>
            </div>
          </dl>

          <table className="w-full text-left">
            <caption className="sr-only">Added and sold per size</caption>
            <thead className="text-xs text-ink/60">
              <tr>
                <th scope="col" className="py-1 font-medium">Size</th>
                <th scope="col" className="py-1 text-right font-medium">Added</th>
                <th scope="col" className="py-1 text-right font-medium">Sold</th>
              </tr>
            </thead>
            <tbody>
              {summary.data.sizes.map((s) => (
                <tr key={s.variantId} className="border-t border-ink/5">
                  <td className="py-1">{s.label}</td>
                  <td className="py-1 text-right tabular-nums">{s.added}</td>
                  <td className="py-1 text-right tabular-nums">{s.sold}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div>
            <h3 className="text-xs font-semibold text-ink/70">Stock now</h3>
            {perLocation.size === 0 ? (
              <p className="mt-1 text-ink/60">No stock at any location.</p>
            ) : (
              <ul className="mt-1 space-y-0.5">
                {[...perLocation].map(([id, l]) => (
                  <li key={id} className="flex justify-between"><span>{l.name}</span><span className="tabular-nums">{l.qty}</span></li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <h3 className="text-xs font-semibold text-ink/70">Recent stock-ins</h3>
            {summary.data.recent.length === 0 ? (
              <p className="mt-1 text-ink/60">No stock has been added yet.</p>
            ) : (
              <ul className="mt-1 divide-y divide-ink/5">
                {summary.data.recent.map((m) => (
                  <li key={m.id} className="py-1.5">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium">+{m.qty} · {m.size}</span>
                      <span className="text-xs text-ink/60">{formatDateTime(m.at)}</span>
                    </div>
                    <div className="text-xs text-ink/60">
                      {m.source.kind === 'PURCHASE_BILL' && billLinks && m.source.billId !== null ? (
                        <Link className="underline" to={`/purchase-bills/${m.source.billId}`}>{sourceText(m.source)}</Link>
                      ) : (
                        sourceText(m.source)
                      )}
                      {' · '}{m.location.name}{m.by ? ` · ${m.by}` : ''}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Card>
  )
}
