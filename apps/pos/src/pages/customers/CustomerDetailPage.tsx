import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { Card, EmptyState, ErrorState, LoadingState, Page, ResponsiveTable } from '@boon/ui'
import { ApiError } from '../../lib/api.ts'
import { fetchShopCustomer } from '../../lib/customers.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'

/** One shop customer with their POS bills; website orders are not shown (or sent) here. */
export function CustomerDetailPage() {
  const id = Number(useParams().id) || 0
  const detail = useQuery({ queryKey: ['pos', 'customers', 'detail', id], queryFn: () => fetchShopCustomer(id), enabled: id > 0 })

  if (id > 0 && detail.isPending) return <Page title="Customer" backTo="/customers"><LoadingState /></Page>
  if (!detail.data) {
    const message = detail.error instanceof ApiError ? detail.error.message : 'Customer not found.'
    return (
      <Page title="Customer" backTo="/customers">
        <Card><ErrorState message={message} onRetry={() => detail.refetch()} /></Card>
      </Page>
    )
  }
  const { customer, orders } = detail.data

  return (
    <Page title={customer.name} subtitle={customer.phone ?? undefined} backTo="/customers" backLabel="Back to customers">
      <Card title="Summary">
        <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
          {[
            ['Shop bills', String(customer.orderCount)],
            ['Bill value', formatPaise(customer.totalSpent)],
            ['Last visit', customer.lastOrderAt ? formatDateTime(customer.lastOrderAt) : '—'],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-ink/60">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card title="Shop bills" flush>
        {orders.length === 0 ? (
          <EmptyState heading="No shop bills" />
        ) : (
          <ResponsiveTable
            label="Shop bills"
            rows={orders}
            rowKey={(o) => o.id}
            rowHref={(o) => `/receipt/${encodeURIComponent(o.orderNo)}`}
            columns={[
              { id: 'bill', header: 'Bill', cell: (o) => <span className="font-medium">{o.orderNo}</span> },
              { id: 'date', header: 'Date', cell: (o) => formatDateTime(o.createdAt) },
              { id: 'shop', header: 'Shop', cell: (o) => o.shop ?? '—' },
              { id: 'items', header: 'Items', numeric: true, cell: (o) => o.itemCount },
              { id: 'total', header: 'Total', numeric: true, cell: (o) => formatPaise(o.total) },
            ]}
            card={{
              primary: (o) => o.orderNo,
              secondary: (o) => [formatDateTime(o.createdAt), o.shop, `${o.itemCount} items`].filter(Boolean).join(' · '),
              trailing: (o) => <span className="font-medium">{formatPaise(o.total)}</span>,
            }}
          />
        )}
      </Card>
    </Page>
  )
}
