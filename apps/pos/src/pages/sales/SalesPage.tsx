import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useShop } from '../../components/Layout.tsx'
import { SaleDeleteDialog, useCanDelete } from '../../components/SaleDeleteDialog.tsx'
import { Badge, ButtonLink, Card, DeleteButton, EmptyState, Page, ResponsiveTable, Toolbar, breakpoints, useIsBelow } from '@boon/ui'
import { formatPaise } from '../../lib/format.ts'
import { fieldClass } from '../../lib/forms.ts'
import { fetchSales, formatIstTime, methodLabel, paymentMethods, salesWindowStart, todayIst, type PaymentMethod } from '../../lib/pos.ts'
import { canEditBills, isShopStaff } from '../../lib/access.ts'
import { fetchMe, meQueryKey } from '../../lib/api.ts'

type Sale = Awaited<ReturnType<typeof fetchSales>>[number]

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
  const [draft, setDraft] = useState(q)
  const canEdit = me.data ? canEditBills(me.data) : false
  // Phones show the ops-style card rows; edit, return, reprint and delete live on the bill itself.
  const phone = useIsBelow(breakpoints.cards)

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  const filtersOn = (method ? 1 : 0) + (returned ? 1 : 0)
  const customerText = (s: Sale) => (s.customer ? `${s.customer.name} · ${s.customer.phone.slice(-10)}` : 'Walk-in')
  const total = (s: Sale) => (
    <>
      <span className="font-medium">{formatPaise(s.total)}</span>
      {s.refunded > 0 && <span className="block text-xs text-critical">−{formatPaise(s.refunded)} returned</span>}
    </>
  )

  return (
    <Page title="Sales" subtitle={`${shop.name} · ${day === todayIst() ? 'Today' : day}`}>
      <Toolbar
        search={draft}
        onSearch={(v) => {
          setDraft(v)
          setParam('q', v.trim())
        }}
        searchLabel="Bill no. or mobile"
        searchPlaceholder="Bill no. or mobile"
        filters={
          <>
            <label className="flex items-center gap-2 text-sm max-sm:flex-col max-sm:items-stretch max-sm:gap-1">
              <span className="font-medium">Paid by</span>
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
          </>
        }
        activeFilters={filtersOn}
        onClearFilters={() => {
          const next = new URLSearchParams(params)
          next.delete('method')
          next.delete('returned')
          setParams(next, { replace: true })
        }}
        actions={
          <label className="text-sm">
            <span className="sr-only">Day</span>
            <input
              type="date"
              value={day}
              min={firstDay}
              max={todayIst()}
              onChange={(e) => setParam('day', e.target.value)}
              className={`${fieldClass} min-h-11 py-2 text-base`}
            />
          </label>
        }
      />
      {firstDay && <p className="text-sm text-ink/60">Showing the last 7 days.</p>}
      <Card flush>
        {sales.data?.length === 0 ? (
          <EmptyState heading="No sales">{q ? 'Nothing matches that search.' : 'No bills on this day yet.'}</EmptyState>
        ) : (
          <ResponsiveTable
            label="Sales"
            rows={sales.data}
            rowKey={(s) => s.orderNo}
            loading={sales.isPending}
            error={sales.isError}
            onRetry={() => sales.refetch()}
            rowHref={(s) => `/receipt/${encodeURIComponent(s.orderNo)}`}
            columns={[
              {
                id: 'bill',
                header: 'Bill',
                cell: (s) => (
                  <>
                    {s.orderNo}
                    {s.editedAt && <span className="block text-xs text-ink/60">Edited {formatIstTime(s.editedAt)}</span>}
                  </>
                ),
              },
              { id: 'time', header: 'Time', cell: (s) => formatIstTime(s.createdAt) },
              { id: 'customer', header: 'Customer', cell: customerText },
              { id: 'method', header: 'Paid by', cell: (s) => s.methods.map(methodLabel).join(' + ') },
              { id: 'billedBy', header: 'Billed by', cell: (s) => s.cashierName ?? '—' },
              { id: 'assistedBy', header: 'Assisted by', cell: (s) => s.assistedByName ?? '—' },
              { id: 'total', header: 'Total', numeric: true, cell: total },
            ]}
            card={{
              primary: (s) => (
                <span className="flex flex-wrap items-center gap-2">
                  {s.orderNo}
                  {s.refunded > 0 && <Badge tone="warning">Returned</Badge>}
                </span>
              ),
              secondary: (s) =>
                `${formatIstTime(s.createdAt)}${s.editedAt ? ` (edited ${formatIstTime(s.editedAt)})` : ''} · ${customerText(s)} · ${s.itemCount} item${s.itemCount === 1 ? '' : 's'} · ${s.methods.map(methodLabel).join(' + ')} · Billed by ${s.cashierName ?? '—'}${s.assistedByName ? ` · Assisted by ${s.assistedByName}` : ''}`,
              trailing: total,
            }}
            rowActions={phone ? undefined : (s) => (
              <div className="flex justify-end gap-2">
                <ButtonLink to={`/receipt/${encodeURIComponent(s.orderNo)}`} className="min-h-11 px-4 max-sm:hidden">
                  View / reprint
                </ButtonLink>
                {canEdit && s.editable && (
                  <ButtonLink to={`/sales/${encodeURIComponent(s.orderNo)}/edit`} className="min-h-11 px-4">
                    Edit
                  </ButtonLink>
                )}
                <ButtonLink to={`/?return=${encodeURIComponent(s.orderNo)}`} className="min-h-11 px-4">
                  Return
                </ButtonLink>
                {canDelete && <DeleteButton size="md" name={`sale ${s.orderNo}`} onClick={() => setDeleting(s.orderNo)} />}
              </div>
            )}
          />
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
