import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useShop } from '../../components/Layout.tsx'
import { SaleDeleteDialog, useCanDelete } from '../../components/SaleDeleteDialog.tsx'
import { ButtonLink, Card, DeleteButton, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { formatPaise } from '../../lib/format.ts'
import { fieldClass } from '../../lib/forms.ts'
import { fetchSales, formatIstTime, methodLabel, paymentMethods, salesWindowStart, todayIst, type PaymentMethod } from '../../lib/pos.ts'
import { isShopStaff } from '../../lib/access.ts'
import { fetchMe, meQueryKey } from '../../lib/api.ts'

export function SalesPage() {
  const shop = useShop()
  const [params, setParams] = useSearchParams()
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  // Shop staff see the last 7 days only; an older day in the URL is clamped, as the API does.
  const firstDay = me.data && isShopStaff(me.data) ? salesWindowStart() : undefined
  const asked = params.get('day') || todayIst()
  const day = firstDay && asked < firstDay ? firstDay : asked
  const q = params.get('q') ?? ''
  const method = (paymentMethods.find((m) => m.value === params.get('method'))?.value ?? '') as PaymentMethod | ''
  const returned = params.get('returned') === '1'
  const sales = useQuery({
    queryKey: ['pos', 'sales', shop.id, day, q, method, returned],
    queryFn: () => fetchSales(shop.id, { day, q, method: method || undefined, returned }),
  })

  const canDelete = useCanDelete()
  const queryClient = useQueryClient()
  const [deleting, setDeleting] = useState<string | null>(null)

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  return (
    <Page title="Sales" subtitle={`${shop.name} · ${day === todayIst() ? 'Today' : day}`}>
      <form role="search" onSubmit={(e) => e.preventDefault()} className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block font-medium">Bill no. or mobile</span>
          <input
            type="search"
            defaultValue={q}
            onChange={(e) => setParam('q', e.target.value.trim())}
            className={`${fieldClass} w-64 py-2.5 text-base`}
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">Day</span>
          <input
            type="date"
            value={day}
            min={firstDay}
            max={todayIst()}
            onChange={(e) => setParam('day', e.target.value)}
            className={`${fieldClass} py-2.5 text-base`}
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">Paid by</span>
          <select value={method} onChange={(e) => setParam('method', e.target.value)} className={`${fieldClass} min-h-11 py-2.5 text-base`}>
            <option value="">Any</option>
            {paymentMethods.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={returned} onChange={(e) => setParam('returned', e.target.checked ? '1' : '')} className="size-5" />
          With returns only
        </label>
      </form>
      {firstDay && <p className="mt-2 text-sm text-ink/60">Showing the last 7 days.</p>}
      <Card flush>
        {sales.isPending && <LoadingState />}
        {sales.isError && <ErrorState onRetry={() => sales.refetch()} />}
        {sales.data?.length === 0 && <EmptyState heading="No sales">{q ? 'Nothing matches that search.' : 'No bills on this day yet.'}</EmptyState>}
        {sales.data && sales.data.length > 0 && (
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-ink/60">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">Bill</th>
                <th scope="col" className="px-4 py-2 font-medium">Time</th>
                <th scope="col" className="px-4 py-2 font-medium">Customer</th>
                <th scope="col" className="px-4 py-2 font-medium">Paid by</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Total</th>
                <th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink/5">
              {sales.data.map((s) => (
                <tr key={s.orderNo}>
                  <td className="px-4 py-2 font-medium">{s.orderNo}</td>
                  <td className="px-4 py-2">{formatIstTime(s.createdAt)}</td>
                  <td className="px-4 py-2">{s.customer ? `${s.customer.name} · ${s.customer.phone.slice(-10)}` : 'Walk-in'}</td>
                  <td className="px-4 py-2">{s.methods.map(methodLabel).join(' + ')}</td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {formatPaise(s.total)}
                    {s.refunded > 0 && <span className="block text-xs text-critical">−{formatPaise(s.refunded)} returned</span>}
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex justify-end gap-2">
                      <ButtonLink to={`/receipt/${encodeURIComponent(s.orderNo)}`} className="min-h-11 px-4">
                        View / reprint
                      </ButtonLink>
                      <ButtonLink to={`/?return=${encodeURIComponent(s.orderNo)}`} className="min-h-11 px-4">
                        Return
                      </ButtonLink>
                      {canDelete && <DeleteButton size="md" name={`sale ${s.orderNo}`} onClick={() => setDeleting(s.orderNo)} />}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <SaleDeleteDialog
        orderNo={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={() => void queryClient.invalidateQueries({ queryKey: ['pos'] })}
      />
    </Page>
  )
}
